import { fillMissingProducts, pendingProducts } from './handover-products';
import { brushPolicy, filterReportSource, localBucket, memberRanking, projectBrushReport,
  type OtaArchive, type OtaBucket, type BrushPolicy } from './report-brush';
import { guardReportHours } from './usage-report-quality';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CurrentUser } from '@bluecat/shared';
import { PrismaService } from '../../database/prisma.service';
import {
  classifyReportProductCategories,
  metric,
  reportIncomeComposition,
  reportNewMemberCount,
  roundMetric,
  type OperationsMetric
} from './operations-dashboard.metrics';
import { rankOfflineRecharge, type RechargeAmountBins } from './offline-recharge-ranking';
import { validateMemberAttribution, type MemberAttribution } from './new-member-attribution';
import { dailyIncome } from './management-report-image';
import type { DailyReport, DailyReportBasis, ManagementReport } from './management-report-image';
import { isReportRedemption, rankReportRedemptions } from './operations-report-rankings';
import { dailyProductFilter, dailyCalendarFacts, dailyHandoverWindow, reportShift, dailyReportShiftFacts, isCalendarSettlement, type DailyProductSale, type DailyProductRefund } from './daily-report-facts';
import { V2UsageAnalyticsService } from './v2-usage-analytics.service';
import { V2OperationsService } from './v2-operations.service';

type ReportType = 'WEEK' | 'MONTH';
type PackageFact = {
  amount: number;
  count: number;
  channels: Record<string, number>;
};
type ReportSource = {
  contractVersion: string;
  externalStoreId: string;
  start: string;
  end: string;
  expectedDays: number;
  coverage: Record<string, string[]>;
  income: {
    subtotal: number;
    netFee: number;
    goods: number;
    rental: number;
    cash: number;
    online: number;
  };
  productCategories: Record<string, number>;
  usageAudit?: {
    ruleVersion: string;
    sourceHash: string;
    sourceRows: number;
    sourceHours: number;
    duplicateRows: number;
    invalidDurationCount: number;
    hoursBasis: string;
    pricingEligible: boolean;
  };
  usage: {
    sessions: number;
    hours: number;
    feeConsumption: number;
    visitingMembers: number;
  };
  members: {
    blueCat: number;
    advanced: number;
    privilege: number;
    onlineNew: number;
  };
  ota: {
    byProduct?: OtaBucket[];
    total: number;
    onlineNewMembers: number;
    packages: { NET_FEE: PackageFact; PACKAGE_TIME: PackageFact };
  };
  machine: { count: number; machineDays: number };
  warnings: string[];
};

type Period = {
  type: ReportType;
  key: string;
  start: string;
  end: string;
  previousStart: string;
  previousEnd: string;
};

type CalculatedFacts = {
  availability: {
    income: boolean;
    products: boolean;
    usage: boolean;
    members: boolean;
    ota: boolean;
  };
  operatingDays: number;
  machineCount: number;
  machineDays: number;
  netFee: number;
  drinks: number;
  food: number;
  rental: number;
  additional: number;
  cigarettes: number;
  productIncome: number;
  mainIncome: number;
  totalIncome: number;
  sessions: number;
  hours: number;
  feeConsumption: number;
  visitingMembers: number;
  newMemberCount: number;
  newPrivilege: number;
  onlineNew: number;
  otaTotal: number;
  netFeePackage: PackageFact;
  packageTime: PackageFact;
};

@Injectable()
export class V2OperationsReportService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(V2OperationsReportService.name);
  private timer?: NodeJS.Timeout;
  private schedulerRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly operations: V2OperationsService,
    private readonly usageAnalytics: V2UsageAnalyticsService
  ) {}

  onModuleInit() {
    if (!this.config.get<boolean>('app.backgroundJobsEnabled')) return;
    this.timer = setInterval(() => void this.runScheduler(), 30_000);
    this.timer.unref();
    setTimeout(() => void this.runScheduler(), 15_000).unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async daily(storeId: string, dateValue: string | undefined, user: CurrentUser, basis: string = 'HANDOVER') {
    if (!user.roles.includes('super_admin') && !user.accessibleStoreIds.includes(storeId))
      throw new ForbiddenException('无权查看该门店报表');
    const date = dateValue || this.previousDay(this.chinaToday());
    const parsed = this.date(date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== date || date >= this.chinaToday())
      throw new BadRequestException('请选择已经结束的日报日期');
    if (basis !== 'HANDOVER' && basis !== 'CALENDAR') throw new BadRequestException('日报统计口径无效');
    const {report}=await this.dailySnapshot(storeId,date,basis);
    return {...report,summary:dailyIncome(report)};
  }

  private async dailySnapshot(storeId: string, date: string, basis: DailyReportBasis = 'HANDOVER') {
    const persisted = basis === 'HANDOVER' ? await this.prisma.v2OperationsReport.findUnique({
      where: { storeId_reportType_periodKey: { storeId, reportType: 'DAY', periodKey: date } },
      select: { payload: true, sourceSummary: true }
    }) : null;
    const policy = await this.reportPolicy(storeId);
    const saved = persisted?.payload as unknown as DailyReport | undefined;
    // Older frozen reports did not carry the merchandise subtotal. Only use
    // the exact handover versions referenced by that snapshot, without writes.
    if (saved?.shifts.some(row=>row.handedOverAt && row.productSales===undefined)) {
      const refs=(persisted?.sourceSummary as {shifts?:{id:string;sourceHash:string}[]}|null)?.shifts;
      if (refs?.length) {
        const original=await this.prisma.v2ShiftRevenueSnapshot.findMany({
          where:{storeId,OR:refs.map(({id,sourceHash})=>({id,sourceHash}))},
          select:{shiftStartedAt:true,shiftEndedAt:true,handedOverAt:true,productSales:true,netFeeIncome:true,rental:true,storeShift:{select:{name:true}}}
        });
        if(original.length===refs.length){
          const prior=dailyReportShiftFacts(original.map(reportShift),[],null);
          for(const row of saved.shifts){
            const match=prior.shifts.find(s=>s.label===row.label&&s.handedOverAt===row.handedOverAt);
            if(match&&row.handedOverAt)row.productSales=match.productSales;
          }
        }
      }
    }
    const excludedIds = (await this.operations.productExclusionCategoryIdsForMonth(storeId, date.slice(0, 7))).sort();
    const previousIds = (persisted?.sourceSummary as { excludedCategoryIds?: string[] } | null)?.excludedCategoryIds ?? [];
    const changeFilter = JSON.stringify(previousIds) !== JSON.stringify(excludedIds);
    const refreshMissing = saved && (pendingProducts(saved) || changeFilter);
    if (persisted && !refreshMissing && (persisted.sourceSummary as { brushSignature?: string } | null)?.brushSignature === policy.signature)
      return { report: persisted.payload as unknown as DailyReport, sourceSummary: persisted.sourceSummary };
    const store = await this.store(storeId);
    const dateAfter = new Date(this.date(date).getTime() + 86_400_000).toISOString().slice(0, 10);
    const calendar = basis === 'CALENDAR';
    const midnight = new Date(`${date}T00:00:00+08:00`);
    const nextMidnight = new Date(`${dateAfter}T00:00:00+08:00`);
    const cutoff = /^([01]\d|2[0-3]):[0-5]\d$/.test(store.businessDayStartsAt) ? store.businessDayStartsAt : '10:00';
    const externalId = store.dataSource?.externalStoreId;
    const [candidates, settled] = await Promise.all([
      calendar ? [] : this.prisma.v2ShiftRevenueSnapshot.findMany({
        where: {
          storeId, handedOverAt: { gte: midnight, lt: new Date(+nextMidnight + 24 * 3_600_000) },
          storeShiftId: { not: null }
        },
        select: {
          id: true, sourceHash: true, shiftStartedAt: true, shiftEndedAt: true, handedOverAt: true,
          netFeeIncome: true, rental: true, productSales: true,
          storeShift: { select: { name: true } }
        }
      }),
      calendar ? this.prisma.v2RevenueSnapshot.findUnique({
        where: { storeId_businessDate_kind: { storeId, businessDate: this.date(date), kind: 'SETTLED_DAILY' } },
        select: { id: true, sourceHash: true, sourcePayload: true, netFeeIncome: true, productSales: true, rental: true }
      }) : null
    ]);
    const window = dailyHandoverWindow(candidates, date, dateAfter, cutoff);
    const { shifts } = window;
    const from = calendar ? midnight : window.start.value;
    const until = calendar ? nextMidnight : window.end.value;
    const transactionStart = new Date(shifts.reduce((min, shift) => Math.min(min, +shift.shiftStartedAt), +midnight));
    const transactionEnd = new Date(shifts.reduce((max, shift) => Math.max(max, +shift.shiftEndedAt), +until));
    const dayOf = (value: Date) => value.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
    const salesStart = dayOf(transactionStart);
    const salesEnd = calendar ? date : dayOf(transactionEnd);
    const [rawRedemptions, traffic, sales, attributionDays] = await Promise.all([
      this.prisma.v2OtaRedemption.findMany({
        where: {
          storeId, businessDate: { gte: this.date(salesStart), lte: this.date(salesEnd) },
          operatedAt: { gte: transactionStart, lt: transactionEnd }
        },
        select: { id: true, sourceHash: true, operatedAt: true, amount: true, platform: true, externalProductId: true, status: true, productName: true, product: { select: { isBrush: true } } }
      }),
      externalId ? this.usageAnalytics.dailyTraffic(externalId, date).catch(() => null) : null,
      externalId ? this.dailyProductSales(externalId, salesStart, salesEnd, !calendar).catch(() => null) : null,
      externalId ? this.memberAttribution(externalId, date, date).catch(() => []) : []
    ]);
    const redemptions = rawRedemptions.map(policy.mark);
    const attribution = attributionDays[0];
    const excludedMembers = attribution?.products.reduce((sum, p) =>
      sum + (policy.excludes({ platform: p.platform, externalProductId: p.productId, productName: p.label }) ? p.count : 0), 0) ?? 0;
    const calendarSettlement = settled && isCalendarSettlement(settled.sourcePayload, date, dateAfter) ? settled : null;
    const filter = excludedIds.length ? dailyProductFilter(excludedIds,
      sales?.rows.some(row => !row.externalCategoryId)
        ? await this.prisma.v2ProductDisplayCategory.findMany({
            where: { storeId }, select: { externalCategoryId: true, name: true }
          }) : []) : undefined;
    const { shifts: dailyShifts, hasAmbiguousSales, productReferences, productChecks } = calendar
      ? dailyCalendarFacts(from, until, calendarSettlement, redemptions, sales?.rows ?? null, filter)
      : dailyReportShiftFacts(shifts, redemptions, sales?.rows ?? null, sales?.refunds, filter);
    const time = (stamp: Date) => stamp.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
    const report: DailyReport = {
      store: this.storeView(store), date, basis, periodStart: from.toISOString(), periodEnd: until.toISOString(), shifts: dailyShifts,
      visits: [
        { label: '到店总人次', value: traffic?.sessionStarts ?? null },
        { label: '到店总人数', value: traffic?.uniqueVisitors ?? null },
        { label: '到店新会员（已核实）', value: attribution?.confirmedVisits ?? null },
        { label: '线上新会员（已核实）', value: attribution ? attribution.onlineNewMembers - excludedMembers : null }
      ],
      notes: [
        calendar ? '自然日统计范围为北京时间 00:00 至次日 00:00。' : `交班日范围（北京时间） ${time(from)} 至 ${time(until)}。`,
        ...(!calendar && (!window.start.actual || !window.end.actual)
          ? [`部分实际晨班交班未采到，缺失边界暂用门店设置 ${cutoff}。`] : []),
        ...(!calendar && window.relabeled ? ['来源班名与交班时段相反，本日报按实际起止时间展示白晚班。'] : []),
        ...(!calendar && shifts.some(row => +row.shiftEndedAt - +row.shiftStartedAt >= 18 * 3600000)
          ? ['存在超长连续班次，保留整班金额，未拆分白晚班。'] : []),
        ...(calendar && !calendarSettlement ? ['缺少可核验的零点至零点结算快照。'] : []),
        '到店人次统计自然日内开台记录，到店人数按同一批开台记录中的可识别访客去重。',
        ...(traffic?.hasUnidentifiedVisitors ? ['存在无法识别的上机访客，实际到店人数可能更多。'] : []),
        ...(filter ? ['商品收入已按本店当月商品销售过滤设置扣除。'] : []),
        ...productChecks.map(check => {
          const label = calendar ? '全天' : check.label;
          const amount = check.actual == null ? '' : `，明细 ¥${check.actual.toFixed(2)}，交班 ¥${check.expected.toFixed(2)}`;
          return `商品明细待核（${label}）${check.reason}${amount}。暂不显示未核实的分类金额。`;
        }),
        ...(hasAmbiguousSales ? ['部分班次时间重叠，相关核销和商品金额待核对。'] : []),
        ...(attribution
          ? [`新会员覆盖本店自 ${attribution.cohortStart} 起已采集开卡的会员，以自然日内首次上机统计。`,
            ...(attribution.unknownRechargeSource || attribution.failedMembers
              ? [`另有 ${attribution.unknownRechargeSource} 人首充来源未核实，${attribution.failedMembers} 人活动记录未核实。`] : [])]
          : ['新会员归因数据未采集。']),
        '— 表示数据未确认。'
      ]
    };
    if (persisted) {
      const frozen = refreshMissing ? fillMissingProducts(saved!, report, changeFilter) : structuredClone(saved!);
      if ((persisted.sourceSummary as { brushSignature?: string } | null)?.brushSignature === policy.signature)
        return { report: frozen, sourceSummary: persisted.sourceSummary };
      for (const shift of frozen.shifts) {
        const same = report.shifts.find(item => item.label === shift.label && item.handedOverAt === shift.handedOverAt);
        shift.amounts[1] = same?.amounts[1] ?? null;
      }
      for (const item of frozen.visits)
        if (item.label.startsWith('线上新会员')) item.value = report.visits[3].value;
      return { report: frozen, sourceSummary: persisted.sourceSummary };
    }
    return {
      report,
      sourceSummary: {
        ruleVersion: 'daily-v8', excludedCategoryIds: excludedIds,
        productChecks, handoverSnapshot: sales?.handoverSnapshot ?? null,
        brushSignature: policy.signature,
        basis,
        settlement: calendarSettlement ? { id: calendarSettlement.id, sourceHash: calendarSettlement.sourceHash } : null,
        externalStoreId: externalId ?? null,
        handoverStart: from.toISOString(),
        handoverEnd: until.toISOString(),
        trafficDate: date,
        hasTrafficCoverage: traffic !== null,
        memberAttribution: attribution ? { sourceHash: attribution.sourceHash, ruleVersion: attribution.ruleVersion, cohortStart: attribution.cohortStart } : null,
        shifts: shifts.map(({ id, sourceHash }) => ({ id, sourceHash })),
        redemptions: redemptions.filter(isReportRedemption).map(({ id, sourceHash }) => ({ id, sourceHash })),
        brushRedemptions: redemptions.filter((row) => row.product?.isBrush).map(({ id, sourceHash }) => ({ id, sourceHash })),
        products: productReferences
      }
    };
  }

  private async dailyProductSales(externalStoreId: string, start: string, end: string, handover: boolean) {
    const query = new URLSearchParams({ externalStoreId, start, end });
    if (handover) query.set('handover', 'true');
    const body = await this.readReportBridge<{
      contractVersion: string;
      rows: DailyProductSale[];
      refunds?: DailyProductRefund[];
      handoverSnapshot?: { through: string; sourceHash: string; ruleVersion: string };
      warnings?: string[];
    }>(`products/sales?${query}`);
    return body.warnings?.length ? null : body;
  }

  monthly(storeId: string, month: string | undefined, user: CurrentUser) {
    return this.read(storeId, this.monthPeriod(month), user);
  }

  weekly(storeId: string, start: string | undefined, user: CurrentUser) {
    return this.read(storeId, this.weekPeriod(start, true), user);
  }

  async generate(
    storeId: string,
    typeValue: string,
    periodValue: string | undefined,
    resync: boolean,
    user: CurrentUser
  ) {
    if (!user.roles.includes('super_admin'))
      throw new BadRequestException('仅超级管理员可以生成报表');
    const type: ReportType = typeValue === 'WEEK' ? 'WEEK' : 'MONTH';
    const period = type === 'WEEK' ? this.weekPeriod(periodValue) : this.monthPeriod(periodValue);
    return this.generateWithRetry(storeId, period, resync, user.id);
  }

  private async read(storeId: string, period: Period, user: CurrentUser) {
    if (
      !user.roles.includes('super_admin') &&
      !user.accessibleStoreIds.includes(storeId)
    )
      throw new ForbiddenException('无权查看该门店报表');
    const store = await this.store(storeId);
    const report = await this.prisma.v2OperationsReport.findUnique({
      where: {
        storeId_reportType_periodKey: {
          storeId,
          reportType: period.type,
          periodKey: period.key
        }
      }
    });
    if (!report || report.status === 'FAILED') {
      return {
        generated: false,
        store: this.storeView(store),
        periodType: period.type,
        periodKey: period.key,
        startDate: period.start,
        endDate: period.end,
        error:
          report?.status === 'FAILED'
            ? user.roles.includes('super_admin')
              ? `报表生成失败：${report.errorReason || '未知错误'}`
              : '报表生成失败，请联系超级管理员重新生成'
            : null
      };
    }
    const payload: Record<string, unknown> = await this.visibleReport(storeId, period, report);
    // Legacy reports may also carry an affected prior period in their comparison.
    // Only consider synchronizations that had occurred when this snapshot was made.
    const legacyResync = payload.usageReview === undefined && (
      report.resynced || !!(await this.prisma.v2OperationsReport.findFirst({
        where: {
          storeId,
          resynced: true,
          periodStart: { lte: this.date(period.end) },
          periodEnd: { gte: this.date(period.previousStart) },
          generatedAt: { lte: report.generatedAt }
        },
        select: { id: true }
      }))
    );
    return {
      generated: true,
      ...payload,
      usageReview: payload.usageReview === true || legacyResync,
      pricingEligible: false
    };
  }

  private async reportPolicy(storeId: string) {
    return brushPolicy(await this.prisma.v2OtaProduct.findMany({
      where: { storeId, isBrush: true }, select: { platform: true, externalProductId: true, name: true }
    }));
  }

  private async visibleReport(storeId: string, period: Period, report: { payload: unknown; sourceSummary: unknown }) {
    const payload = guardReportHours(report.payload as Record<string, unknown>);
    if (!Array.isArray(payload.groupPurchase) || !payload.groupPurchase.length) return payload;
    const policy = await this.reportPolicy(storeId);
    const archive = (report.sourceSummary as { otaFilter?: OtaArchive } | null)?.otaFilter;
    if (archive ? archive.signature === policy.signature : policy.empty) return payload;
    const legacyPeriod = async (start: string, end: string) => {
      const rows = await this.prisma.v2OtaRedemption.findMany({
        where: { storeId, businessDate: { gte: this.date(start), lte: this.date(end) } },
        select: { platform: true, externalProductId: true, productName: true, status: true, amount: true }
      });
      return { products: rows.flatMap(localBucket), machineDays: Number(payload.machineCount ?? 0) *
        this.operatingDays(start, end, null, null) };
    };
    const inputs = archive ?? {
      current: await legacyPeriod(period.start, period.end),
      previous: await legacyPeriod(period.previousStart, period.previousEnd)
    };
    return projectBrushReport(payload as Parameters<typeof projectBrushReport>[0], policy, inputs, !archive);
  }

  private async generateWithRetry(
    storeId: string,
    period: Period,
    resync: boolean,
    generatedBy: string | null
  ) {
    this.assertCompleted(period);
    let error: unknown;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await this.generateOnce(storeId, period, resync, generatedBy, attempt);
      } catch (caught) {
        error = caught;
        if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 30_000));
      }
    }
    const reason = this.reason(error);
    await this.prisma.v2OperationsReport.upsert({
      where: {
        storeId_reportType_periodKey: {
          storeId,
          reportType: period.type,
          periodKey: period.key
        }
      },
      create: {
        storeId,
        reportType: period.type,
        periodKey: period.key,
        periodStart: this.date(period.start),
        periodEnd: this.date(period.end),
        status: 'FAILED',
        payload: {},
        errorReason: reason,
        attemptCount: 3,
        generatedBy,
        resynced: resync
      },
      update: {
        status: 'FAILED',
        errorReason: reason,
        attemptCount: 3,
        generatedAt: new Date(),
        generatedBy,
        resynced: resync
      }
    });
    throw new BadRequestException(`报表生成失败：${reason}`);
  }

  private async generateOnce(
    storeId: string,
    period: Period,
    resync: boolean,
    generatedBy: string | null,
    attempt: number,
    previewOnly = false
  ) {
    const store = await this.store(storeId);
    if (!store.dataSource?.externalStoreId)
      throw new BadRequestException('门店尚未绑定 X 系统账号');
    if (resync)
      await this.resyncPeriod(store.dataSource.externalStoreId, period.start, period.end);
    let [previousSource, currentSource] = await Promise.all([
      this.source(store.dataSource.externalStoreId, period.previousStart, period.previousEnd),
      this.source(store.dataSource.externalStoreId, period.start, period.end)
    ]);
    if (!generatedBy && !resync && this.hasIncompleteCoverage(currentSource)) {
      await this.resyncMissing(store.dataSource.externalStoreId, period.start, period.end, currentSource);
      currentSource = await this.source(store.dataSource.externalStoreId, period.start, period.end);
    }
    const policy = await this.reportPolicy(storeId);
    const rawCurrent = currentSource;
    const rawPrevious = previousSource;
    previousSource = filterReportSource(previousSource, policy);
    currentSource = filterReportSource(currentSource, policy);
    const previous = this.calculate(
      previousSource,
      store.openedOn,
      store.closedOn,
      store.machineCount
    );
    const current = this.calculate(
      currentSource,
      store.openedOn,
      store.closedOn,
      store.machineCount
    );
    const groups = this.groups(period.type, previous, current);
    const [redemptions, offlineRecharge, memberProducts] = await Promise.all([
      this.rankings(storeId, period, rawCurrent, policy),
      this.offlineRechargeRanking(store.dataSource.externalStoreId, period),
      this.memberProductRanking(store.dataSource.externalStoreId, period, policy)
    ]);
    const { rankings: redemptionRankings, redemptionReferences, brushReferences } = redemptions;
    const rankings = [...redemptionRankings.slice(0, 2), offlineRecharge.ranking, memberProducts.ranking, ...redemptionRankings.slice(2)];
    const generatedAt = new Date();
    const usageReview = [previousSource, currentSource].some((source) =>
      source.warnings.some((warning) =>
        ['surf_invalid_duration_excluded', 'surf_capacity_review_required'].includes(warning)
      )
    );
    const partial = (usageReview || memberProducts.incomplete || rankings.some((ranking) => ranking.note && ranking.code !== 'NEW_MEMBER') || currentSource.warnings.some((item) => item.includes('coverage_incomplete')));
    const payload = guardReportHours({
      store: this.storeView(store),
      generated: true,
      periodType: period.type,
      periodKey: period.key,
      startDate: period.start,
      endDate: period.end,
      previousStartDate: period.previousStart,
      previousEndDate: period.previousEnd,
      comparison: period.type === 'WEEK' ? 'WEEK_OVER_WEEK' : 'MONTH_OVER_MONTH',
      groups,
      usageReview,
      pricingEligible: false,
      rankings,
      groupPurchase: this.groupPurchaseRows(previous, current),
      incomeComposition: this.incomeComposition(currentSource, current),
      generatedAt: generatedAt.toISOString(),
      machineCount: current.machineCount,
      machineDays: current.machineDays,
      previousMachineCount: previous.machineCount,
      previousMachineDays: previous.machineDays
    });
    const status = partial || payload.usageReview ? 'PARTIAL' : 'COMPLETE';
    if (previewOnly) return payload;
    const sourceSummary = {
      otaFilter: rawCurrent.ota.byProduct && rawPrevious.ota.byProduct ? {
        ruleVersion: 'store-brush-v1', signature: policy.signature, attribution: memberProducts.attribution,
        current: { products: rawCurrent.ota.byProduct, machineDays: current.machineDays, kept: current.otaTotal },
        previous: { products: rawPrevious.ota.byProduct, machineDays: previous.machineDays, kept: previous.otaTotal }
      } : undefined,
      redemptionRanking: { ruleVersion: 'redemption-ranking-v2', records: redemptionReferences, brushRecords: brushReferences },
      offlineRechargeRanking: offlineRecharge.sourceSummary,
      memberAttributionRanking: memberProducts.sourceSummary,
      current: { coverage: currentSource.coverage, warnings: currentSource.warnings, usageAudit: currentSource.usageAudit },
      previous: { coverage: previousSource.coverage, warnings: previousSource.warnings, usageAudit: previousSource.usageAudit }
    };
    const report = await this.prisma.v2OperationsReport.upsert({
      where: {
        storeId_reportType_periodKey: {
          storeId,
          reportType: period.type,
          periodKey: period.key
        }
      },
      create: {
        storeId,
        reportType: period.type,
        periodKey: period.key,
        periodStart: this.date(period.start),
        periodEnd: this.date(period.end),
        status,
        payload: JSON.parse(JSON.stringify(payload)),
        sourceSummary: JSON.parse(JSON.stringify(sourceSummary)),
        attemptCount: attempt,
        generatedAt,
        generatedBy,
        resynced: resync
      },
      update: {
        status,
        payload: JSON.parse(JSON.stringify(payload)),
        sourceSummary: JSON.parse(JSON.stringify(sourceSummary)),
        errorReason: null,
        attemptCount: attempt,
        generatedAt,
        generatedBy,
        resynced: resync
      }
    });
    return { generated: true, ...(report.payload as Record<string, unknown>) };
  }

  private calculate(
    source: ReportSource,
    openedOn: Date | null,
    closedOn: Date | null,
    fallbackMachineCount: number
  ): CalculatedFacts {
    const operatingDays = this.operatingDays(source.start, source.end, openedOn, closedOn);
    const { drinks, food, cigarettes, additional } =
      classifyReportProductCategories(source.productCategories ?? {});
    const rental = Number(source.income.rental ?? 0);
    const productIncome = drinks + food + rental;
    const otaTotal = Number(source.ota.total ?? 0);
    const netFee = Number(source.income.netFee ?? 0) + otaTotal;
    const machineCount = Math.max(
      0,
      Number(source.machine.count || fallbackMachineCount || 0)
    );
    return {
      availability: {
        income: (source.coverage.income?.length ?? 0) > 0,
        products: (source.coverage.products?.length ?? 0) > 0,
        usage: (source.coverage.surf?.length ?? 0) > 0,
        members: (source.coverage.members?.length ?? 0) > 0,
        ota: (source.coverage.ota?.length ?? 0) > 0
      },
      operatingDays,
      machineCount,
      machineDays: machineCount * operatingDays,
      netFee,
      drinks,
      food,
      rental,
      additional,
      cigarettes,
      productIncome,
      mainIncome: netFee + productIncome,
      totalIncome: Number(source.income.subtotal ?? 0) + otaTotal,
      sessions: Number(source.usage.sessions ?? 0),
      hours: Number(source.usage.hours ?? 0),
      feeConsumption: Number(source.usage.feeConsumption ?? 0),
      visitingMembers: Number(source.usage.visitingMembers ?? 0),
      newMemberCount: reportNewMemberCount(source.members),
      newPrivilege: Number(source.members.privilege ?? 0),
      onlineNew: Number(source.members.onlineNew ?? 0),
      otaTotal,
      netFeePackage: source.ota.packages.NET_FEE,
      packageTime: source.ota.packages.PACKAGE_TIME
    };
  }

  private groups(type: ReportType, previous: CalculatedFacts, current: CalculatedFacts) {
    const m = (
      code: string,
      label: string,
      unit: OperationsMetric['unit'],
      getter: (facts: CalculatedFacts) => number | null
    ) => metric(code, label, unit, getter(previous), getter(current), 'X_MANAGER_REPORT_SOURCE_V1');
    const divide = (a: number, b: number) => (b > 0 ? roundMetric(a / b) : null);
    const available = (
      facts: CalculatedFacts,
      keys: Array<keyof CalculatedFacts['availability']>
    ) => keys.some((key) => facts.availability[key]);
    const value = (
      facts: CalculatedFacts,
      keys: Array<keyof CalculatedFacts['availability']>,
      getter: (item: CalculatedFacts) => number | null
    ) => (available(facts, keys) ? getter(facts) : null);
    const required = (
      facts: CalculatedFacts,
      keys: Array<keyof CalculatedFacts['availability']>,
      getter: (item: CalculatedFacts) => number | null
    ) => (keys.every((key) => facts.availability[key]) ? getter(facts) : null);
    const operating = [
      m('NET_FEE_INCOME', '网费', 'CURRENCY', (f) => value(f, ['income', 'ota'], (x) => x.netFee)),
      m('DRINK_SALES', '饮品', 'CURRENCY', (f) => value(f, ['products'], (x) => x.drinks)),
      m('FOOD_SALES', '餐食', 'CURRENCY', (f) => value(f, ['products'], (x) => x.food)),
      m('RENTAL_INCOME', '设备租赁', 'CURRENCY', (f) => value(f, ['income'], (x) => x.rental)),
      m('ADDITIONAL_PRODUCT_SALES', '附加商品', 'CURRENCY', (f) => value(f, ['products'], (x) => x.additional)),
      ...(type === 'MONTH' ? [m('CIGARETTE_SALES', '香烟', 'CURRENCY', (f) => value(f, ['products'], (x) => x.cigarettes))] : []),
      m('MAIN_REVENUE', '主营业务收入', 'CURRENCY', (f) => value(f, ['income', 'products', 'ota'], (x) => x.mainIncome)),
      ...(type === 'MONTH' ? [m('TOTAL_REVENUE', '月收入', 'CURRENCY', (f) => value(f, ['income', 'ota'], (x) => x.totalIncome))] : []),
      m('NET_FEE_PER_MACHINE_DAY', '单日单台网费收入', 'CURRENCY', (f) => value(f, ['income', 'ota'], (x) => divide(x.netFee, x.machineDays))),
      m('PRODUCT_PER_MACHINE_DAY', '单日单台商品收入', 'CURRENCY', (f) => value(f, ['income', 'products'], (x) => divide(x.productIncome, x.machineDays))),
      m('REVENUE_PER_MACHINE_DAY', '单日单台主营业务收入', 'CURRENCY', (f) => value(f, ['income', 'products', 'ota'], (x) => divide(x.mainIncome, x.machineDays)))
    ];
    const usage = [
      m('SESSION_COUNT', type === 'MONTH' ? '月上机人次' : '周上机人次', 'COUNT', (f) => value(f, ['usage'], (x) => x.sessions)),
      m('SESSION_HOURS', type === 'MONTH' ? '月上机时长' : '周上机时长', 'HOURS', (f) => value(f, ['usage'], (x) => x.hours)),
      m('NET_FEE_CONSUMPTION', type === 'MONTH' ? '月网费消耗' : '周网费消耗', 'CURRENCY', (f) => value(f, ['usage'], (x) => x.feeConsumption)),
      m('DAILY_SESSION_COUNT', '日均上机人次', 'COUNT', (f) => value(f, ['usage'], (x) => divide(x.sessions, x.operatingDays))),
      m('HOURS_PER_MACHINE_DAY', '单日单台上机时长', 'HOURS', (f) => value(f, ['usage'], (x) => divide(x.hours, x.machineDays))),
      m('PRODUCT_REVENUE_PER_SESSION', '每人次商品收入', 'CURRENCY', (f) => required(f, ['usage'], (x) => available(x, ['income', 'products']) ? divide(x.productIncome, x.sessions) : null)),
      m('UTILIZATION_RATE', '上机率', 'PERCENT', (f) => value(f, ['usage'], (x) => divide(x.hours, x.machineDays * 24))),
      m('CONSUMPTION_PER_MACHINE_DAY', '单日单台网费消耗', 'CURRENCY', (f) => value(f, ['usage'], (x) => divide(x.feeConsumption, x.machineDays))),
      m('HOURS_PER_SESSION', '每人次上机时长', 'HOURS', (f) => value(f, ['usage'], (x) => divide(x.hours, x.sessions))),
      m('TURNOVER_RATE', '翻台率', 'RATIO', (f) => value(f, ['usage'], (x) => divide(x.sessions, x.machineDays)))
    ];
    const members = [
      m('NEW_MEMBER_COUNT', '新增会员（蓝猫/女神/学生）', 'COUNT', (f) => value(f, ['members'], (x) => x.newMemberCount)),
      m('NEW_PRIVILEGE_MEMBER_COUNT', '新增女神/学生特权', 'COUNT', (f) => value(f, ['members'], (x) => x.newPrivilege)),
      m('NEW_ONLINE_MEMBER_COUNT', '新增线上会员', 'COUNT', (f) => value(f, ['ota'], (x) => x.onlineNew)),
      m('VISITING_MEMBER_COUNT', type === 'MONTH' ? '本月到店会员数' : '本周到店会员数', 'COUNT', (f) => value(f, ['usage'], (x) => x.visitingMembers)),
      ...(type === 'MONTH' ? [m('DAILY_NEW_MEMBER_COUNT', '日均新会员数', 'COUNT', (f) => value(f, ['members'], (x) => divide(x.newMemberCount, x.operatingDays)))] : []),
      m('NEW_MEMBER_RATE', '新会员占比', 'PERCENT', (f) => required(f, ['members', 'usage'], (x) => divide(x.newMemberCount, x.visitingMembers))),
      m('ONLINE_NEW_MEMBER_SHARE', '线上新会员占新会员比', 'PERCENT', (f) => required(f, ['members', 'ota'], (x) => divide(x.onlineNew, x.newMemberCount))),
      m('SPEND_PER_VISITING_MEMBER', '每会员消费', 'CURRENCY', (f) => required(f, ['usage'], (x) => available(x, ['income', 'products', 'ota']) ? divide(x.mainIncome, x.visitingMembers) : null)),
      m('RECHARGE_CONSUMPTION_RATE', '会员充值消耗比', 'PERCENT', (f) =>
        required(f, ['usage'], (x) =>
          available(x, ['income', 'ota'])
            ? divide(x.netFee - x.packageTime.amount, x.feeConsumption)
            : null
        )
      )
    ];
    return [
      { code: 'OPERATING_REVENUE', label: '运营数据', metrics: operating },
      { code: 'COMPUTER_USAGE', label: '上机数据', metrics: usage },
      { code: 'MEMBERS', label: '会员数据', metrics: members }
    ];
  }

  private async memberAttribution(externalStoreId: string, start: string, end: string) {
    const query = new URLSearchParams({ externalStoreId, start, end });
    const source = await this.readReportBridge<MemberAttribution>(`operations/member-attribution?${query}`);
    return validateMemberAttribution(source, externalStoreId, start, end);
  }

  private async memberProductRanking(externalStoreId: string, period: Period, policy: BrushPolicy) {
    const definition = { code: 'NEW_MEMBER', label: '新会员团购前 3（已核实）', unit: '人' };
    try {
      const days = await this.memberAttribution(externalStoreId, period.start, period.end);
      const { rows, note } = memberRanking(days, period.start, period.end, policy);
      const cohortStart = days.map((day) => day.cohortStart).sort().at(-1);
      return {
        ranking: { ...definition, rows, note: note ?? (rows.length ? `统计本店自 ${cohortStart} 起已采集开卡、首充可核验的会员` : null) },
        incomplete: Boolean(note),
        attribution: { days, start: period.start, end: period.end },
        sourceSummary: days.map(({ businessDate, cohortStart, sourceHash, ruleVersion }) =>
          ({ businessDate, cohortStart, sourceHash, ruleVersion }))
      };
    } catch {
      return { ranking: { ...definition, rows: [], note: '新会员归因数据暂不可用' }, incomplete: true, sourceSummary: [] };
    }
  }

  private async offlineRechargeRanking(externalStoreId: string, period: Period) {
    const definition = { code: 'OFFLINE_RECHARGE', label: '线下充值金额档位前 5', unit: '笔' };
    try {
      const query = new URLSearchParams({ externalStoreId, start: period.start, end: period.end });
      const source = await this.readReportBridge<RechargeAmountBins>(`recharge/amount-bins?${query}`);
      const { rows, note, sourceSummary } = rankOfflineRecharge(source, period, externalStoreId);
      return { ranking: { ...definition, rows, note }, sourceSummary };
    } catch (error) {
      const reason = this.reason(error);
      this.logger.warn(`线下充值档位读取失败（${period.type} ${period.key}）：${reason}`);
      return { ranking: { ...definition, rows: [], note: '线下充值档位数据暂不可用' }, sourceSummary: { reason } };
    }
  }

  private async rankings(storeId: string, period: Period, source: ReportSource, policy: BrushPolicy) {
    const from = new Date(`${period.start}T00:00:00+08:00`);
    const until = new Date(new Date(`${period.end}T00:00:00+08:00`).getTime() + 86_400_000);
    const rawRows = await this.prisma.v2OtaRedemption.findMany({
      where: {
        storeId, businessDate: { gte: this.date(period.start), lte: this.date(period.end) },
        operatedAt: { gte: from, lt: until }
      },
      select: { id: true, sourceHash: true, externalProductId: true, platform: true, productName: true, status: true, product: { select: { isBrush: true } } },
      orderBy: [{ operatedAt: 'asc' }, { id: 'asc' }]
    });
    const rows = rawRows.map(policy.mark);
    const ranked = rankReportRedemptions(rows);
    const expectedCount = source.ota.packages.NET_FEE.count + source.ota.packages.PACKAGE_TIME.count;
    const coveredDays = source.coverage.ota?.length ?? 0;
    const complete = coveredDays === source.expectedDays && ranked.sourceCount === expectedCount;
    const note = complete ? null : '核销数据覆盖不完整';
    const rankings = [
      { code: 'MEITUAN', label: '美团团购前 5', rows: ranked.meituan, note, unit: '份' },
      { code: 'DOUYIN', label: '抖音团购前 5', rows: ranked.douyin, note, unit: '份' },
      { code: 'PACKAGE_TIME', label: '包时团购前 3', rows: ranked.packages, note, unit: '份' }
    ];
    return {
      rankings,
      redemptionReferences: rows.filter(isReportRedemption).map(({ id, sourceHash }) => ({ id, sourceHash })),
      brushReferences: rows.filter((row) => row.product?.isBrush).map(({ id, sourceHash }) => ({ id, sourceHash }))
    };
  }

  private groupPurchaseRows(previous: CalculatedFacts, current: CalculatedFacts) {
    return [
      this.packageRow('NET_FEE', '网费团购', previous.netFeePackage, current.netFeePackage, current.netFee, previous.availability.ota, current.availability.ota),
      this.packageRow('PACKAGE_TIME', '包时团购', previous.packageTime, current.packageTime, current.netFee, previous.availability.ota, current.availability.ota)
    ];
  }

  private packageRow(code: string, label: string, previous: PackageFact, current: PackageFact, denominator: number, previousAvailable: boolean, currentAvailable: boolean) {
    return {
      code,
      label,
      previousAmount: previousAvailable ? roundMetric(Number(previous.amount ?? 0)) : null,
      currentAmount: currentAvailable ? roundMetric(Number(current.amount ?? 0)) : null,
      changeRate:
        !previousAvailable || !currentAvailable
          ? null
          : previous.amount === 0
          ? current.amount === 0
            ? 0
            : null
          : (current.amount - previous.amount) / previous.amount,
      percentage: currentAvailable && denominator > 0 ? current.amount / denominator : null,
      channels: currentAvailable ? current.channels ?? {} : {}
    };
  }

  private incomeComposition(source: ReportSource, facts: CalculatedFacts) {
    return reportIncomeComposition({
      subtotal: source.income.subtotal,
      cash: source.income.cash,
      otaTotal: source.ota.total,
      otaChannels: {
        MEITUAN: this.channel(source, 'MEITUAN'),
        DOUYIN: this.channel(source, 'DOUYIN'),
        AMAP: this.channel(source, 'AMAP')
      },
      incomeAvailable: facts.availability.income,
      otaAvailable: facts.availability.ota
    });
  }

  private channel(source: ReportSource, platform: string) {
    return Object.values(source.ota.packages).reduce(
      (total, item) => total + Number(item.channels?.[platform] ?? 0),
      0
    );
  }

  private async source(externalStoreId: string, start: string, end: string): Promise<ReportSource> {
    const query = new URLSearchParams({ externalStoreId, start, end });
    return this.readReportBridge<ReportSource>(`operations/report-source?${query}`);
  }

  private async readReportBridge<T extends { contractVersion: string }>(path: string): Promise<T> {
    const base = this.config.get<string>('app.bluecatBridgeBaseUrl')?.replace(/\/bridge\/bluecat\/?$/, '');
    const token = this.config.get<string>('app.bluecatBridgeReadToken');
    if (!base || !token) throw new BadRequestException('未配置报表数据桥接');
    const response = await fetch(`${base}/bridge/bluecat/v1/${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000)
    });
    if (!response.ok) throw new Error(`采集服务请求失败：HTTP ${response.status}`);
    const body = (await response.json()) as T;
    if (body.contractVersion !== '1.0') throw new Error('采集服务契约版本不兼容');
    return body;
  }

  private async resyncPeriod(externalStoreId: string, start: string, end: string) {
    const batch = Date.now();
    for (const day of this.days(start, end)) {
      for (const module of ['income', 'products', 'surf', 'members', 'ota'])
        await this.operations.runCollectorTask(module, day, `report:${batch}:${externalStoreId}:${module}:${day}`, externalStoreId);
    }
  }

  private hasIncompleteCoverage(source: ReportSource) {
    return ['income', 'products', 'surf', 'members', 'ota'].some(
      (module) => (source.coverage[module]?.length ?? 0) < source.expectedDays
    );
  }

  private async resyncMissing(externalStoreId: string, start: string, end: string, source: ReportSource) {
    const batch = Date.now();
    const moduleMap: Record<string, string> = {
      income: 'income', products: 'products', surf: 'surf', members: 'members', ota: 'ota'
    };
    for (const [coverageKey, module] of Object.entries(moduleMap)) {
      const existing = new Set(source.coverage[coverageKey] ?? []);
      for (const day of this.days(start, end)) {
        if (existing.has(day)) continue;
        await this.operations.runCollectorTask(
          module,
          day,
          `report-auto:${batch}:${externalStoreId}:${module}:${day}`,
          externalStoreId
        );
      }
    }
  }

  async previewDelivery(storeId: string, type: 'DAY' | 'WEEK' | 'MONTH', value: string | undefined, user: CurrentUser) {
    const store = await this.prisma.v2Store.findFirst({
      where: { id: storeId, deletedAt: null, status: { notIn: ['CLOSED', 'PREPARING'] } },
      select: { id: true }
    });
    if (!store) throw new BadRequestException('当前门店不可推送');
    if (value !== undefined) {
      const date = type === 'MONTH' ? value + '-01' : value;
      const parsed = this.date(date);
      if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date)
        throw new BadRequestException('请选择有效的报表周期');
    }
    if (type === 'DAY') {
      const report = await this.daily(storeId, value, user);
      return this.operations.previewManagement(storeId, user.id, type, report.date, report);
    }
    const period = type === 'WEEK' ? this.weekPeriod(value) : this.monthPeriod(value);
    this.assertCompleted(period);
    const report = await this.prisma.v2OperationsReport.findUnique({
      where: { storeId_reportType_periodKey: { storeId, reportType: type, periodKey: period.key } }
    });
    const payload =
      report && report.status !== 'FAILED'
        ? await this.visibleReport(storeId, period, report)
        : await this.generateOnce(storeId, period, false, user.id, 1, true);
    return this.operations.previewManagement(
      storeId,
      user.id,
      type,
      period.key,
      payload as unknown as ManagementReport
    );
  }

  private async runScheduler() {
    if (this.schedulerRunning) return;
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short',
      hourCycle: 'h23'
    }).formatToParts(now);
    const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    const hour = value('hour');
    const minute = value('minute');
    const time = `${hour}:${minute}`;
    const isSunday = value('weekday') === 'Sun';
    const isMonthStart = value('day') === '01';
    const generationDue = hour === '10' && Number(minute) <= 5;
    const deliveryDue = time >= '12:00';
    const periods = this.scheduledPeriods(isSunday, isMonthStart);
    this.schedulerRunning = true;
    try {
      await this.scheduleDaily(time);
      await this.operations.retryManagement();
      if (!periods.length || (!generationDue && !deliveryDue)) return;
      const stores = await this.prisma.v2Store.findMany({
        where: {
          deletedAt: null,
          status: { notIn: ['PREPARING', 'CLOSED'] },
          dataSource: { isNot: null }
        },
        select: { id: true }
      });
      for (const period of periods) {
        const pending = deliveryDue ? await this.pendingManagementGroups(period.type, period.key) : [];
        const eligible = generationDue ? stores : stores.filter((store) =>
          pending.some((config) => config.storeId === store.id)
        );
        for (const store of eligible) {
          try {
            await this.generateMissing(store.id, period);
            if (deliveryDue) await this.deliver(store.id, period);
          } catch (error) {
            this.logger.error(`门店 ${store.id} ${period.type} ${period.key} 处理失败：${this.reason(error)}`);
          }
        }
      }
    } catch (error) {
      this.logger.error(`运营报表定时检查失败：${this.reason(error)}`);
    } finally {
      this.schedulerRunning = false;
    }
  }

  private async scheduleDaily(time: string) {
    const date = this.previousDay(this.chinaToday());
    const configs = await this.pendingManagementGroups('DAY', date, time);
    await Promise.all(configs.map(async ({ id, storeId }) => {
      const where = { storeId_reportType_periodKey: { storeId, reportType: 'DAY', periodKey: date } };
      try {
        const store = await this.prisma.v2Store.findFirst({
          where: { id: storeId, deletedAt: null, status: { notIn: ['CLOSED', 'PREPARING'] } }, select: { id: true }
        });
        if (!store) return;
        const { report, sourceSummary } = await this.dailySnapshot(storeId, date);
        if (time < '12:00' && pendingProducts(report)) return;
        await this.prisma.v2OperationsReport.upsert({
          where, update: {},
          create: {
            storeId, reportType: 'DAY', periodKey: date, periodStart: this.date(date), periodEnd: this.date(date),
            status: 'PARTIAL', payload: JSON.parse(JSON.stringify(report)),
            ...(sourceSummary && { sourceSummary })
          },
          select: { payload: true }
        });
        await this.operations.sendDailyManagementReport(storeId, report);
      } catch (error) {
        this.logger.error(`日报 ${id} ${date} 处理失败：${this.reason(error)}`);
      }
    }));
  }

  private async pendingManagementGroups(type: 'DAY' | ReportType, periodKey: string, time?: string) {
    const configs = await this.prisma.v2WecomWebhookConfig.findMany({
      where: {
        reportType: 'MANAGEMENT', deletedAt: null, enabled: true, scheduleEnabled: true,
        [type==='DAY'?'dailyEnabled':type==='WEEK'?'weeklyEnabled':'monthlyEnabled']:true,
        ...(time && { scheduleTime: { lte: time } }),
        pushLogs: { none: { reportType: type, reportMonth: periodKey,
          OR: [{requestedBy: null}, {status: {in:['PROCESSING','SUCCESS']}}] } }
      },
      select: { id: true, storeIds: true }
    });
    return configs.flatMap(({ id, storeIds }) =>
      Array.isArray(storeIds) && typeof storeIds[0] === 'string' ? [{ id, storeId: storeIds[0] }] : []
    );
  }

  private scheduledPeriods(week: boolean, month: boolean) {
    const periods: Period[] = [];
    if (week) periods.push(this.weekPeriod());
    if (month) periods.push(this.monthPeriod());
    return periods;
  }

  private async deliver(storeId: string, period: Period) {
    const report = await this.prisma.v2OperationsReport.findUnique({
      where: { storeId_reportType_periodKey: { storeId, reportType: period.type, periodKey: period.key } },
      select: { payload: true, status: true, sourceSummary: true }
    });
    if (!report || report.status === 'FAILED') return;
    await this.operations.sendManagementReport(storeId, period.type, period.key, await this.visibleReport(storeId, period, report) as unknown as ManagementReport);
  }

  private async generateMissing(storeId: string, period: Period) {
    const exists = await this.prisma.v2OperationsReport.findUnique({
      where: { storeId_reportType_periodKey: { storeId, reportType: period.type, periodKey: period.key } },
      select: { status: true }
    });
    if (exists) return;
    try {
      await this.generateWithRetry(storeId, period, false, null);
    } catch (error) {
      this.logger.error(`自动生成 ${period.type} ${period.key} 失败：${this.reason(error)}`);
    }
  }

  private async store(storeId: string) {
    const store = await this.prisma.v2Store.findFirst({
      where: { id: storeId, deletedAt: null },
      select: {
        id: true, code: true, name: true, shortName: true, machineCount: true,
        openedOn: true, closedOn: true, businessDayStartsAt: true,
        dataSource: { select: { externalStoreId: true } }
      }
    });
    if (!store) throw new NotFoundException('门店不存在');
    return store;
  }

  private storeView(store: Awaited<ReturnType<V2OperationsReportService['store']>>) {
    return { id: store.id, code: store.code, name: store.name, shortName: store.shortName, machineCount: store.machineCount };
  }

  private monthPeriod(value?: string): Period {
    const today = this.chinaToday();
    const currentMonth = today.slice(0, 7);
    const key = /^\d{4}-\d{2}$/.test(value ?? '') ? value! : this.shiftMonth(currentMonth, -1);
    const previous = this.shiftMonth(key, -1);
    return {
      type: 'MONTH', key,
      start: `${key}-01`, end: this.previousDay(`${this.shiftMonth(key, 1)}-01`),
      previousStart: `${previous}-01`, previousEnd: this.previousDay(`${key}-01`)
    };
  }

  private weekPeriod(value?: string, readLegacy = false): Period {
    const anchor = this.date(/^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ? value! : this.chinaToday());
    // Explicit Monday keys still identify persisted reports from the previous calendar.
    const legacyMonday = readLegacy && value && anchor.getUTCDay() === 1;
    const weekday = legacyMonday ? 0 : anchor.getUTCDay();
    let start = new Date(anchor.getTime() - weekday * 86_400_000);
    if (!value) start = new Date(start.getTime() - 7 * 86_400_000);
    const previous = new Date(start.getTime() - 7 * 86_400_000);
    return {
      type: 'WEEK', key: start.toISOString().slice(0, 10),
      start: start.toISOString().slice(0, 10),
      end: new Date(start.getTime() + 6 * 86_400_000).toISOString().slice(0, 10),
      previousStart: previous.toISOString().slice(0, 10),
      previousEnd: new Date(previous.getTime() + 6 * 86_400_000).toISOString().slice(0, 10)
    };
  }

  private assertCompleted(period: Period) {
    if (period.end >= this.chinaToday()) throw new BadRequestException('仅可生成已结束的完整周期报表');
  }

  private operatingDays(start: string, end: string, openedOn: Date | null, closedOn: Date | null) {
    const effectiveStart = openedOn && openedOn > this.date(start) ? openedOn : this.date(start);
    const effectiveEnd = closedOn && closedOn < this.date(end) ? closedOn : this.date(end);
    return effectiveEnd < effectiveStart ? 0 : Math.floor((effectiveEnd.getTime() - effectiveStart.getTime()) / 86_400_000) + 1;
  }

  private *days(start: string, end: string) {
    for (let cursor = this.date(start); cursor <= this.date(end); cursor = new Date(cursor.getTime() + 86_400_000))
      yield cursor.toISOString().slice(0, 10);
  }

  private shiftMonth(month: string, offset: number) {
    const [year, monthNumber] = month.split('-').map(Number);
    return new Date(Date.UTC(year, monthNumber - 1 + offset, 1)).toISOString().slice(0, 7);
  }

  private previousDay(value: string) {
    return new Date(this.date(value).getTime() - 86_400_000).toISOString().slice(0, 10);
  }

  private date(value: string) {
    return new Date(`${value}T00:00:00.000Z`);
  }

  private chinaToday() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
  }

  private reason(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
}
