import { minute, windowReport } from './usage-window';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CurrentUser, DiningInsights, GuestReplay } from '@bluecat/shared';
import { seatReport } from './seat-insights';
import { PrismaService } from '../../database/prisma.service';
import {
  buildUsageStrategies,
  type UsageStrategyAdvice
} from './usage-analytics-strategy';

type TrafficPoint = {
  hour: number;
  sessionStarts: number;
  sessionEnds: number;
  averageSessionStarts: number;
  averageSessionEnds: number;
  uniqueVisitors: number;
  usageHours: number;
  feeConsumption: number;
  averageConcurrent: number;
  peakConcurrent: number;
  seatRate: number | null;
};

export type V2UsageAnalytics = {
  contractVersion: '1.0';
  externalStoreId: string;
  start: string;
  end: string;
  expectedDays: number;
  coverageDays: string[];
  machineSnapshot: {
    date: string | null;
    capturedAt: string | null;
    machineCount: number;
    areaCount: number;
  };
  totals: {
    recordedHours?: number;
    occupiedSeconds?: number;
    sessionCount: number;
    usageHours: number;
    feeConsumption: number;
    timedFeeConsumption: number;
  };
  capacity: {
    configuredMachineCount: number;
    observedMachineCount: number;
    machineCount: number;
    expectedMachineHours: number;
    seatRate: number | null;
  };
  traffic: {
    sessionStarts: number;
    sessionEnds: number;
    uniqueVisitors: number;
    identifiedSessionStarts: number;
    customerIdentificationRate: number | null;
    averageStayHours: number;
    peakConcurrent: number;
    feePerVisitor: number;
  };
  customerSegments: {
    uniqueVisitors: number;
    firstObservedVisitors: number;
    returningVisitors: number;
    repeatVisitors: number;
    repeatRate: number | null;
    frequentVisitors: number;
    dormantReturnVisitors: number;
    historyStartDate: string | null;
  };
  areas: Array<{
    areaName: string;
    machineCount: number;
    configuredMachineCount: number;
    observedMachineCount: number;
    sessionCount: number;
    usageHours: number;
    feeConsumption: number;
    feePerUsageHour: number;
    utilizationRate: number | null;
  }>;
  machines: Array<{
    machineNumber: string;
    areaName: string;
    configured: boolean;
    sessionCount: number;
    usageHours: number;
    feeConsumption: number;
    utilizationRate: number;
  }>;
  hourly: TrafficPoint[];
  weekdayHourly: Array<{
    weekday: number;
    weekdayLabel: string;
    hour: number;
    dayCount: number;
    sessionStarts: number;
    sessionEnds: number;
    averageSessionStarts: number;
    averageSessionEnds: number;
    uniqueVisitors: number;
    averageUniqueVisitors: number;
    usageHours: number;
    averageConcurrent: number;
    peakConcurrent: number;
    seatRate: number | null;
    feeConsumption: number;
  }>;
  dailyAreas: Array<{
    date: string;
    areas: Array<{
      areaName: string;
      machineCount: number;
      usageHours: number;
      feeConsumption: number;
      utilizationRate: number | null;
    }>;
  }>;
  dailyTraffic: Array<{
    recordedHours?: number;
    occupiedSeconds?: number;
    date: string;
    weekday: number;
    weekdayLabel: string;
    sessionStarts: number;
    sessionEnds: number;
    uniqueVisitors: number;
    usageHours: number;
    averageConcurrent: number;
    peakConcurrent: number;
    seatRate: number | null;
    feeConsumption: number;
  }>;
  quality: {
    ruleVersion?: string;
    sourceHash?: string;
    sourceRows?: number;
    duplicateRows?: number;
    hoursBasis?: 'machine_interval_union';
    sourceValidHours?: number;
    capacityBasis?: string;
    pricingEligible?: boolean;
    overCapacity?: Array<{
      machineNumber: string;
      date: string;
      recordedSeconds: number;
    }>;
    invalidDurationCount: number;
    missingAreaCount: number;
    missingMachineCount: number;
    unmappedObservedMachineCount: number;
    unusedConfiguredMachineCount: number;
    warnings: string[];
  };
};

type StoreView = {
  id: string;
  code: string;
  name: string;
  shortName: string | null;
  dataSource: { sourceSystem: string; externalStoreId: string } | null;
};

const analyticsCacheTtlMs = 30 * 60 * 1000;
const analyticsCacheLimit = 64;

@Injectable()
export class V2UsageAnalyticsService {
  private readonly analyticsCache = new Map<
    string,
    { value: V2UsageAnalytics; expiresAt: number }
  >();
  private readonly pendingAnalytics = new Map<
    string,
    Promise<V2UsageAnalytics>
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService
  ) {}

  async read(
    storeId: string,
    start: string | undefined,
    end: string | undefined,
    user: CurrentUser
  ) {
    const range = this.range(start, end);
    const store = await this.authorizedStore(storeId, user);
    const externalStoreId = this.externalStoreId(store);
    const analytics = await this.fetchAnalytics(
      externalStoreId,
      range.start,
      range.end
    );
    return { store: this.storeView(store), ...analytics };
  }

  private async authorizedStore(storeId: string, user: CurrentUser) {
    if (
      !user.roles.includes('super_admin') &&
      !user.accessibleStoreIds.includes(storeId)
    )
      throw new ForbiddenException('无权查看该门店上机分析');
    const store = await this.prisma.v2Store.findFirst({
      where: { id: storeId, deletedAt: null, status: { not: 'CLOSED' } },
      select: {
        id: true,
        code: true,
        name: true,
        shortName: true,
        dataSource: { select: { sourceSystem: true, externalStoreId: true } }
      }
    });
    if (!store) throw new NotFoundException('门店不存在或已闭店');
    return store;
  }

  async guestReplay(
    storeId: string,
    at: string,
    user: CurrentUser
  ): Promise<GuestReplay> {
    if (
      typeof at !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) ||
      !Number.isFinite(Date.parse(at + 'Z')) ||
      new Date(at + 'Z').toISOString().slice(0, 16) !== at ||
      at.slice(0, 10) >=
        new Date(Date.now() + 28800000).toISOString().slice(0, 10)
    )
      throw new BadRequestException('请选择北京时间昨天或更早的回放时间');
    const store = await this.authorizedStore(storeId, user);
    const externalStoreId = this.externalStoreId(store).toUpperCase();
    const base = this.config
      .get<string>('app.bluecatBridgeBaseUrl')
      ?.replace(/\/bridge\/bluecat\/?$/, '');
    const token = this.config.get<string>('app.bluecatBridgeReadToken');
    if (!base || !token) throw new BadRequestException('未配置客情数据桥接');
    const query = new URLSearchParams({ externalStoreId, at });
    const response = await fetch(
      `${base}/bridge/bluecat/v1/operations/guest-replay?${query}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(25000)
      }
    ).catch(() => null);
    if (!response?.ok)
      throw new BadRequestException('历史客情读取失败，请稍后重试');
    const data = await response.json().catch(() => null);
    const invalid = () => new BadRequestException('客情数据格式或范围不匹配');
    if (
      data?.contractVersion !== '1.0' ||
      data.mode !== 'replay' ||
      data.ruleVersion !== 'guest-replay-v1' ||
      data.externalStoreId !== externalStoreId ||
      data.at !== at ||
      !Array.isArray(data.rows)
    )
      throw invalid();
    const count = (n: number, max = Number.MAX_SAFE_INTEGER) => {
      if (!Number.isSafeInteger(n) || n < 0 || n > max) throw invalid();
      return n;
    };
    const label = (s: string) => {
      if (typeof s !== 'string' || !s.trim() || s.length > 256) throw invalid();
      return s;
    };
    const seen = new Set<string>();
    const rows = data.rows.map((r: GuestReplay['rows'][number]) => {
      const seat = label(r?.seat);
      if (seen.has(seat)) throw invalid();
      seen.add(seat);
      const baseRow = {
        seat,
        area: label(r.area),
        elapsed: r.elapsed === null ? null : count(r.elapsed)
      };
      const p = r.profile;
      if (p === null) return { ...baseRow, profile: null };
      if (
        !p ||
        r.elapsed === null ||
        !Array.isArray(p.seats) ||
        p.seats.length > 3 ||
        !Array.isArray(p.products) ||
        p.products.length > 3 ||
        !Array.isArray(p.bands) ||
        p.bands.length !== 6 ||
        p.bands.reduce((a, b) => a + count(b), 0) !== p.sessions ||
        (p.lastDate !== null &&
          (!/^\d{4}-\d{2}-\d{2}$/.test(label(p.lastDate)) ||
            p.lastDate >= at.slice(0, 10)))
      )
        throw invalid();
      return {
        ...baseRow,
        profile: {
          days: count(p.days, 30),
          sessions: count(p.sessions),
          minutes: count(p.minutes),
          lastDate: p.lastDate,
          seats: p.seats.map(label),
          bands: p.bands,
          food: count(p.food),
          drink: count(p.drink),
          products: p.products.map((x) => ({
            name: label(x?.name),
            lines: count(x.lines)
          }))
        }
      };
    });
    return {
      at,
      mode: 'replay',
      historyDays: count(data.historyDays, 30),
      salesDays: count(data.salesDays, 30),
      rows
    };
  }

  private readonly windowCache = new Map<
    string,
    { expires: number; value: Promise<ReturnType<typeof windowReport>> }
  >();

  async usageWindow(
    storeId: string,
    from: string | undefined,
    to: string | undefined,
    fromTime: string,
    toTime: string,
    user: CurrentUser
  ) {
    const { start, end } = this.range(from, to);
    const begin = minute(fromTime),
      finish = minute(toTime);
    if (begin === finish)
      throw new BadRequestException('起止时刻不能相同，请选择全天或其他时段');
    const externalStoreId = this.externalStoreId(
      await this.authorizedStore(storeId, user)
    );
    const key = JSON.stringify([externalStoreId, start, end, begin, finish]);
    const hit = this.windowCache.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    const value = this.loadWindow(externalStoreId, start, end, begin, finish);
    if (this.windowCache.size >= analyticsCacheLimit)
      this.windowCache.delete(this.windowCache.keys().next().value!);
    this.windowCache.set(key, {
      expires: Date.now() + analyticsCacheTtlMs,
      value
    });
    try {
      return await value;
    } catch (error) {
      if (this.windowCache.get(key)?.value === value)
        this.windowCache.delete(key);
      throw error;
    }
  }

  private async loadWindow(
    externalStoreId: string,
    start: string,
    end: string,
    begin: number,
    finish: number
  ) {
    const base = this.config
      .get<string>('app.bluecatBridgeBaseUrl')
      ?.replace(/\/bridge\/bluecat\/?$/, '');
    const token = this.config.get<string>('app.bluecatBridgeReadToken');
    if (!base || !token) throw new BadRequestException('未配置机位数据桥接');
    const query = new URLSearchParams({
      externalStoreId,
      start,
      end,
      begin: String(begin),
      finish: String(finish)
    });
    const [response, usage] = await Promise.all([
      fetch(`${base}/bridge/bluecat/v1/operations/usage-window?${query}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(25000)
      }).catch(() => null),
      this.fetchAnalytics(externalStoreId, start, end)
    ]);
    if (!response?.ok)
      throw new BadRequestException('时段分析暂不可用，请稍后重试');
    return windowReport(
      await response.json().catch(() => null),
      usage,
      externalStoreId,
      start,
      end,
      begin,
      finish
    );
  }

  private readonly seatCache = new Map<
    string,
    { expires: number; value: Promise<ReturnType<typeof seatReport>> }
  >();

  async seats(
    storeId: string,
    from: string | undefined,
    to: string | undefined,
    user: CurrentUser
  ) {
    const { start, end } = this.range(from, to);
    const externalStoreId = this.externalStoreId(
      await this.authorizedStore(storeId, user)
    );
    const key = JSON.stringify([externalStoreId, start, end]);
    const hit = this.seatCache.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    const value = this.loadSeats(externalStoreId, start, end);
    if (this.seatCache.size >= analyticsCacheLimit)
      this.seatCache.delete(this.seatCache.keys().next().value!);
    this.seatCache.set(key, {
      expires: Date.now() + analyticsCacheTtlMs,
      value
    });
    try {
      return await value;
    } catch (error) {
      if (this.seatCache.get(key)?.value === value) this.seatCache.delete(key);
      throw error;
    }
  }

  private async loadSeats(externalStoreId: string, start: string, end: string) {
    const base = this.config
      .get<string>('app.bluecatBridgeBaseUrl')
      ?.replace(/\/bridge\/bluecat\/?$/, '');
    const token = this.config.get<string>('app.bluecatBridgeReadToken');
    if (!base || !token) throw new BadRequestException('未配置机位数据桥接');
    const query = new URLSearchParams({ externalStoreId, start, end });
    const [response, usage] = await Promise.all([
      fetch(`${base}/bridge/bluecat/v1/operations/seat-insights?${query}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(25000)
      }).catch(() => null),
      this.fetchAnalytics(externalStoreId, start, end)
    ]);
    if (!response?.ok)
      throw new BadRequestException('机位画像暂不可用，请稍后重试');
    return seatReport(
      await response.json().catch(() => null),
      usage,
      externalStoreId,
      start,
      end
    );
  }

  async dining(
    storeId: string,
    from: string | undefined,
    to: string | undefined,
    user: CurrentUser
  ): Promise<DiningInsights> {
    const { start, end } = this.range(from, to);
    const expectedDays = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
    if (expectedDays > 31)
      throw new BadRequestException('餐饮画像每次最多查询 31 天');
    const store = await this.authorizedStore(storeId, user);
    const externalStoreId = this.externalStoreId(store).toUpperCase();
    const base = this.config
      .get<string>('app.bluecatBridgeBaseUrl')
      ?.replace(/\/bridge\/bluecat\/?$/, '');
    const token = this.config.get<string>('app.bluecatBridgeReadToken');
    if (!base || !token) throw new BadRequestException('未配置餐饮数据桥接');
    const query = new URLSearchParams({ externalStoreId, start, end });
    const response = await fetch(
      `${base}/bridge/bluecat/v1/operations/dining-attribution?${query}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20000)
      }
    ).catch(() => null);
    if (!response?.ok)
      throw new BadRequestException('餐饮画像暂不可用，请稍后重试');
    const body = await response.json().catch(() => null);
    const row = body?.rows?.[0];
    const invalid = () => new BadRequestException('餐饮数据格式或范围不匹配');
    if (
      body?.contractVersion !== '1.0' ||
      body.externalStoreId !== externalStoreId ||
      body.start !== start ||
      body.end !== end ||
      row?.ruleVersion !== 'dining-session-v1' ||
      row.expectedDays !== expectedDays ||
      !Array.isArray(row.timeBuckets) ||
      row.timeBuckets.length !== 6 ||
      !Array.isArray(row.categories) ||
      row.categories.length !== 2 ||
      !row.outcomes ||
      !Array.isArray(row.topAreas) ||
      !Array.isArray(row.topProducts)
    )
      throw invalid();
    const count = (n: number) => {
      if (!Number.isSafeInteger(n) || n < 0) throw invalid();
      return n;
    };
    const leaders = (items: DiningInsights['topAreas']) =>
      items.slice(0, 5).map((item) => {
        if (typeof item?.name !== 'string') throw invalid();
        return { name: item.name, lines: count(item.lines) };
      });
    const outcomes = Object.fromEntries(
      [
        'matched',
        'missingSeatOrCard',
        'nonCustomer',
        'noSession',
        'ambiguous',
        'identityMismatch',
        'invalidTime'
      ].map((key) => [key, count(row.outcomes[key] ?? 0)])
    );
    const categories = (['food', 'drink'] as const).map((category) => {
      const entry = row.categories.find(
        (item: DiningInsights['categories'][number]) =>
          item?.category === category
      );
      return {
        category,
        lines: count(entry?.lines),
        members: count(entry?.members)
      };
    });
    const timeBuckets: number[] = row.timeBuckets.map(count);
    if (
      Object.values(outcomes).reduce((a, b) => a + b, 0) !== row.diningLines ||
      timeBuckets.reduce((a, b) => a + b, 0) !== outcomes.matched ||
      categories[0].lines + categories[1].lines !== outcomes.matched ||
      categories[0].members + categories[1].members - row.bothMembers !==
        row.memberCount ||
      row.repeatMembers > row.memberCount ||
      row.salesDays > expectedDays ||
      row.sessionDays > expectedDays
    )
      throw invalid();
    return {
      expectedDays,
      salesDays: count(row.salesDays),
      sessionDays: count(row.sessionDays),
      diningLines: count(row.diningLines),
      memberCount: count(row.memberCount),
      repeatMembers: count(row.repeatMembers),
      bothMembers: count(row.bothMembers),
      outcomes,
      categories,
      timeBuckets,
      topAreas: leaders(row.topAreas),
      topProducts: leaders(row.topProducts)
    };
  }

  async dailyTraffic(externalStoreId: string, date: string) {
    const analytics = await this.fetchAnalytics(externalStoreId, date, date);
    if (!analytics.coverageDays.includes(date)) return null;
    // The period aggregate can include visitors whose sessions started before midnight.
    const daily = analytics.dailyTraffic.find((row) => row.date === date);
    if (!daily) return null;
    const { sessionStarts, uniqueVisitors } = daily;
    const { identifiedSessionStarts } = analytics.traffic;
    return {
      sessionStarts,
      uniqueVisitors,
      hasUnidentifiedVisitors: identifiedSessionStarts < sessionStarts
    };
  }

  storeOptions(user: CurrentUser) {
    return this.prisma.v2Store.findMany({
      where: {
        deletedAt: null,
        status: { not: 'CLOSED' },
        ...(user.roles.includes('super_admin')
          ? {}
          : { id: { in: user.accessibleStoreIds } })
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, shortName: true, status: true }
    });
  }

  async ranking(
    start: string | undefined,
    end: string | undefined,
    user: CurrentUser
  ) {
    const range = this.range(start, end);
    const scopedIds = user.roles.includes('super_admin')
      ? undefined
      : user.accessibleStoreIds;
    const stores = await this.prisma.v2Store.findMany({
      where: {
        deletedAt: null,
        status: { notIn: ['PREPARING', 'CLOSED'] },
        ...(scopedIds ? { id: { in: scopedIds } } : {}),
        dataSource: { is: { sourceSystem: 'X_MANAGER' } }
      },
      select: {
        id: true,
        code: true,
        name: true,
        shortName: true,
        dataSource: { select: { sourceSystem: true, externalStoreId: true } }
      },
      orderBy: { code: 'asc' }
    });
    // Bridge summaries run the same aggregation and then drop detail fields.
    // Reuse the full result for store switches and concurrent detail requests.
    const fetched = await this.mapLimit(stores, 2, async (store) => {
      try {
        const analytics = await this.fetchAnalytics(
          this.externalStoreId(store),
          range.start,
          range.end
        );
        const peak = analytics.hourly.reduce<TrafficPoint | null>(
          (best, item) =>
            !best || item.averageConcurrent > best.averageConcurrent
              ? item
              : best,
          null
        );
        const low = analytics.weekdayHourly
          .filter((item) => item.dayCount > 0)
          .reduce<(typeof analytics.weekdayHourly)[number] | null>(
            (best, item) =>
              !best || item.averageSessionStarts < best.averageSessionStarts
                ? item
                : best,
            null
          );
        const topArea = analytics.areas[0];
        return {
          available: true as const,
          store: this.storeView(store),
          coverageDays: analytics.coverageDays.length,
          expectedDays: analytics.expectedDays,
          machineCount: analytics.capacity.machineCount,
          configuredMachineCount: analytics.capacity.configuredMachineCount,
          observedMachineCount: analytics.capacity.observedMachineCount,
          seatRate: analytics.capacity.seatRate ?? 0,
          sessionStarts: analytics.traffic.sessionStarts,
          uniqueVisitors: analytics.traffic.uniqueVisitors,
          repeatRate: analytics.customerSegments.repeatRate ?? 0,
          averageStayHours: analytics.traffic.averageStayHours,
          peakConcurrent: analytics.traffic.peakConcurrent,
          feePerVisitor: analytics.traffic.feePerVisitor,
          peakHour: peak?.hour ?? null,
          lowWindow: low
            ? `${low.weekdayLabel} ${String(low.hour).padStart(2, '0')}:00`
            : null,
          topAreaShare:
            topArea && analytics.totals.usageHours > 0
              ? this.round(
                  (topArea.usageHours / analytics.totals.usageHours) * 100
                )
              : 0,
          qualityWarnings: analytics.quality.warnings,
          pricingEligible: analytics.quality.pricingEligible === true,
          requiresReview:
            analytics.quality.invalidDurationCount > 0 ||
            analytics.quality.missingMachineCount > 0 ||
            !!analytics.quality.overCapacity?.length ||
            analytics.traffic.peakConcurrent > analytics.capacity.machineCount ||
            analytics.dailyTraffic.some(
              (day) => day.usageHours > analytics.capacity.machineCount * 24
            ),
          suggestions: [] as UsageStrategyAdvice[]
        };
      } catch (error) {
        return {
          available: false as const,
          store: this.storeView(store),
          error: error instanceof Error ? error.message : '上座数据读取失败'
        };
      }
    });
    const available = fetched.filter(
      (item): item is Extract<(typeof fetched)[number], { available: true }> =>
        item.available
    );
    const comparable = available.filter(
      (item) =>
        !item.requiresReview &&
        item.coverageDays === item.expectedDays &&
        item.machineCount > 0 &&
        item.sessionStarts > 0
    );
    const benchmarks = {
      seatRate: this.median(comparable.map((item) => item.seatRate)),
      repeatRate: this.median(comparable.map((item) => item.repeatRate)),
      averageStayHours: this.median(
        comparable.map((item) => item.averageStayHours)
      ),
      feePerVisitor: this.median(comparable.map((item) => item.feePerVisitor))
    };
    available.sort((left, right) => right.seatRate - left.seatRate);
    const bottomStart = Math.max(
      0,
      available.length - Math.max(3, Math.ceil(available.length * 0.2))
    );
    available.forEach((item, index) => {
      Object.assign(item, {
        rank: index + 1,
        bottomStore:
          comparable.includes(item) &&
          index >= bottomStart &&
          item.seatRate < benchmarks.seatRate,
        suggestions: !comparable.includes(item)
          ? []
          : buildUsageStrategies(item, benchmarks, index >= bottomStart).filter(
              (advice) => item.pricingEligible || advice.code === 'PEAK_CONVERSION'
            )
      });
    });
    return {
      start: range.start,
      end: range.end,
      storeCount: fetched.length,
      availableStoreCount: available.length,
      benchmarks,
      items: [...available, ...fetched.filter((item) => !item.available)]
    };
  }

  private range(start: string | undefined, end: string | undefined) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(start ?? '') ||
      !/^\d{4}-\d{2}-\d{2}$/.test(end ?? '')
    )
      throw new BadRequestException('请选择有效的开始和结束日期');
    const startAt = Date.parse(`${start}T00:00:00Z`);
    const endAt = Date.parse(`${end}T00:00:00Z`);
    if (!Number.isFinite(startAt) || !Number.isFinite(endAt) || startAt > endAt)
      throw new BadRequestException('结束日期不能早于开始日期');
    if ((endAt - startAt) / 86_400_000 > 62)
      throw new BadRequestException('单次查询最多支持 63 天');
    return { start: start!, end: end! };
  }

  private externalStoreId(store: StoreView) {
    if (
      store.dataSource?.sourceSystem !== 'X_MANAGER' ||
      !store.dataSource.externalStoreId
    )
      throw new BadRequestException('门店尚未关联 X 管家数据源');
    return store.dataSource.externalStoreId;
  }

  private storeView(store: StoreView) {
    return {
      id: store.id,
      code: store.code,
      name: store.name,
      shortName: store.shortName
    };
  }

  private async fetchAnalytics(
    externalStoreId: string,
    start: string,
    end: string
  ) {
    const key = JSON.stringify([externalStoreId, start, end]);
    const cached = this.analyticsCache.get(key);
    if (cached) {
      this.analyticsCache.delete(key);
      if (cached.expiresAt > Date.now()) {
        this.analyticsCache.set(key, cached);
        return cached.value;
      }
    }
    const pending = this.pendingAnalytics.get(key);
    if (pending) return pending;

    const request = this.loadAnalytics(externalStoreId, start, end)
      .then((value) => {
        if (this.analyticsCache.size >= analyticsCacheLimit) {
          const oldest = this.analyticsCache.keys().next().value;
          if (oldest !== undefined) this.analyticsCache.delete(oldest);
        }
        this.analyticsCache.set(key, {
          value,
          expiresAt: Date.now() + analyticsCacheTtlMs
        });
        return value;
      })
      .finally(() => this.pendingAnalytics.delete(key));
    this.pendingAnalytics.set(key, request);
    return request;
  }

  private async loadAnalytics(
    externalStoreId: string,
    start: string,
    end: string
  ) {
    const base = this.config
      .get<string>('app.bluecatBridgeBaseUrl')
      ?.replace(/\/bridge\/bluecat\/?$/, '');
    const token = this.config.get<string>('app.bluecatBridgeReadToken');
    if (!base || !token) throw new BadRequestException('未配置上机数据桥接');
    const query = new URLSearchParams({
      externalStoreId,
      start,
      end
    });
    const response = await fetch(
      `${base}/bridge/bluecat/v1/operations/usage-analytics?${query}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20_000)
      }
    );
    if (!response.ok)
      throw new BadRequestException(
        `上机数据读取失败：HTTP ${response.status}`
      );
    const analytics = (await response.json()) as V2UsageAnalytics;
    if (analytics.contractVersion !== '1.0')
      throw new BadRequestException('上机数据契约版本不兼容');
    return analytics;
  }

  private median(values: number[]) {
    if (!values.length) return 0;
    const sorted = [...values].sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2
      ? sorted[middle]
      : this.round((sorted[middle - 1] + sorted[middle]) / 2);
  }

  private round(value: number) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private async mapLimit<T, R>(
    items: T[],
    limit: number,
    mapper: (item: T) => Promise<R>
  ) {
    const results = new Array<R>(items.length);
    let cursor = 0;
    const workers = Array.from(
      { length: Math.min(limit, items.length) },
      async () => {
        while (cursor < items.length) {
          const index = cursor++;
          results[index] = await mapper(items[index]);
        }
      }
    );
    await Promise.all(workers);
    return results;
  }
}
