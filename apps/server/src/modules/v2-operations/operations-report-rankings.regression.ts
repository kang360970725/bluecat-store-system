import { fillMissingProducts, handoverAttempt, pendingProducts } from './handover-products';
import { brushPolicy, filterReportSource, projectBrushReport, summarizeOta } from './report-brush';
import { metric } from './operations-dashboard.metrics';
import type { CurrentUser } from '@bluecat/shared';
import { exceedsPeriodCapacity, guardReportHours } from './usage-report-quality';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../database/prisma.service';
import { V2OperationsReportService } from './v2-operations-report.service';
import { V2UsageAnalyticsService } from './v2-usage-analytics.service';
import { V2OperationsService } from './v2-operations.service';
import { dailyIncome, dailyReportSvg, managementReportSvg } from './management-report-image';
import { dailyProductFilter, dailyCalendarFacts, dailyHandoverWindow, dailyReportShiftFacts, isCalendarSettlement } from './daily-report-facts';
import { attributionProductKey, rankNewMemberProducts, validateMemberAttribution, type MemberAttributionDay } from './new-member-attribution';
import { rankOfflineRecharge, type RechargeAmountBins } from './offline-recharge-ranking';
import { rankReportRedemptions } from './operations-report-rankings';

const cohortDay: MemberAttributionDay = {
  businessDate: '2026-12-01', cohortStart: '2026-11-24', ruleVersion: 'fixture', sourceHash: 'snapshot',
  candidateMembers: 8, confirmedVisits: 4, onlineNewMembers: 3, unknownRechargeSource: 1,
  unlinkedOnlineProducts: 0, failedMembers: 0,
  products: [{ platform: 'MEITUAN', productId: '1', label: '会员包', count: 2 },
    { platform: 'DOUYIN', productId: '2', label: '刷单标记', count: 1 }]
};
const memberDays = validateMemberAttribution({
  contractVersion: '1.0', externalStoreId: 'FIXTURE', start: cohortDay.businessDate, end: cohortDay.businessDate,
  coverageDays: [cohortDay.businessDate], rows: [cohortDay]
}, 'fixture', cohortDay.businessDate, cohortDay.businessDate);
const memberTop = rankNewMemberProducts(memberDays, cohortDay.businessDate, cohortDay.businessDate,
  new Set([attributionProductKey('DOUYIN', '2')]));
assert.deepEqual(memberTop.rows, [{ label: '会员包', count: 2 }]);
assert.match(memberTop.note ?? '', /待核实/);
assert.equal(rankNewMemberProducts(memberDays, cohortDay.businessDate, '2026-12-02', new Set()).rows.length, 0);
const twoMemberDays = [...memberDays, { ...cohortDay, businessDate: '2026-12-02' }];
assert.deepEqual(rankNewMemberProducts(twoMemberDays, cohortDay.businessDate, '2026-12-02',
  new Set([attributionProductKey('DOUYIN', '2')])).rows, [{ label: '会员包', count: 4 }]);


const rechargePeriod = { start: '2026-12-01', end: '2026-12-02' };
const rechargeFixture: RechargeAmountBins = {
  ...rechargePeriod, contractVersion: '1.0', externalStoreId: 'FIXTURE',
  scope: 'COUNTER', coverageDays: ['2026-12-01', '2026-12-02'], missingDays: [], unknownChannelDays: [],
  rows: [
    { businessDate: '2026-12-01', principalFen: 10000, transactionCount: 2, sourceHash: 'first', ruleVersion: 'fixture' },
    { businessDate: '2026-12-02', principalFen: 10000, transactionCount: 5, sourceHash: 'second', ruleVersion: 'fixture' },
    { businessDate: '2026-12-02', principalFen: 3000, transactionCount: 8, sourceHash: 'second', ruleVersion: 'fixture' },
    { businessDate: '2026-12-02', principalFen: 90000, transactionCount: 1, sourceHash: 'second', ruleVersion: 'fixture' }
  ]
};
const recharge = rankOfflineRecharge(rechargeFixture, rechargePeriod, 'fixture');
assert.deepEqual(recharge.rows.map(({ count }) => count), [8, 7, 1]);
assert.match(recharge.rows[0].label, /30\.00/);
assert.equal(recharge.note, null);
assert.equal(rankOfflineRecharge({ ...rechargeFixture, unknownChannelDays: ['2026-12-02'] }, rechargePeriod, 'fixture').rows.length, 0);
assert.equal(rankOfflineRecharge({ ...rechargeFixture, rows: [] }, rechargePeriod, 'fixture').note, null);
assert.throws(() => rankOfflineRecharge({ ...rechargeFixture, rows: [...rechargeFixture.rows, rechargeFixture.rows[0]] }, rechargePeriod, 'fixture'));

const monthlyRecharge = {
  ...rechargeFixture,
  end: '2026-12-31',
  coverageDays: Array.from({ length: 31 }, (_, index) => `2026-12-${String(index + 1).padStart(2, '0')}`),
  rows: [
    ...rechargeFixture.rows,
    ...[7000, 8000, 9000].map((principalFen) => ({
      businessDate: '2026-12-03', principalFen, transactionCount: 7, sourceHash: 'third', ruleVersion: 'fixture'
    }))
  ]
};
const monthlyTop = rankOfflineRecharge(monthlyRecharge, monthlyRecharge, 'FIXTURE').rows;
assert.deepEqual(monthlyTop.map(({ count }) => count), [8, 7, 7, 7, 7]);
assert.match(monthlyTop[1].label, /70\.00/);
assert.match(monthlyTop[4].label, /100\.00/);
const partialRecharge = { ...rechargeFixture, coverageDays: ['2026-12-01'], missingDays: ['2026-12-02'], rows: [rechargeFixture.rows[0]] };
assert.match(rankOfflineRecharge(partialRecharge, rechargePeriod, 'FIXTURE').note ?? '', /1\/2/);

const row = { externalProductId: '123', platform: '美团', productName: '包时畅玩', status: '1' };
const ranked = rankReportRedemptions([
  row,
  { ...row, productName: '包时畅玩新版' },
  { ...row, platform: '抖音' },
  { ...row, productName: '正常标题', product: { isBrush: true } },
  { ...row, status: 'REFUNDED' },
  { ...row, externalProductId: '456', productName: '测试包时' }
]);
assert.equal(ranked.count, 3);
assert.equal(ranked.sourceCount, 4);
assert.deepEqual(ranked.meituan, [{ label: '包时畅玩新版', count: 2 }]);
assert.deepEqual(ranked.douyin, [{ label: '包时畅玩', count: 1 }]);
assert.deepEqual(ranked.packages.map(({ count }) => count), [2, 1]);
const dateTime = (time: string) => new Date(time + '+08:00');
const shift = {
  shiftStartedAt: dateTime('2026-12-06T09:00:00'), shiftEndedAt: dateTime('2026-12-06T21:00:00'),
  handedOverAt: dateTime('2026-12-06T21:05:00'), netFeeIncome: 80, rental: 0, productSales: 20,
  storeShift: { name: '白班' }
};
const night = {
  ...shift, shiftStartedAt: dateTime('2026-12-06T21:00:00'), shiftEndedAt: dateTime('2026-12-07T09:00:00'),
  handedOverAt: dateTime('2026-12-07T09:05:00'), productSales: 0, storeShift: { name: '夜班' }
};
const priorNight = { ...night, handedOverAt: dateTime('2026-12-06T09:07:00') };
const handover = dailyHandoverWindow([priorNight, shift, night], '2026-12-06', '2026-12-07', '09:00');
assert.deepEqual(handover.shifts, [shift, night]);
assert.equal(handover.start.value.toISOString(), '2026-12-06T01:07:00.000Z');
assert.equal(handover.end.value.toISOString(), '2026-12-07T01:05:00.000Z');
assert.equal(dailyHandoverWindow([], '2026-12-06', '2026-12-07', '10:00').start.value.getUTCHours(), 2);
assert.equal(isCalendarSettlement({ data_start_time: '2026-12-06 00:00:00', data_end_time: '2026-12-06 23:59:59' }, '2026-12-06', '2026-12-07'), true);
assert.equal(isCalendarSettlement({ data_start_time: '2026-12-06 09:00:00', data_end_time: '2026-12-07 09:00:00' }, '2026-12-06', '2026-12-07'), false);
const natural = dailyCalendarFacts(dateTime('2026-12-06T00:00:00'), dateTime('2026-12-07T00:00:00'),
  null, [{ operatedAt: dateTime('2026-12-06T23:59:59'), amount: 10, status: 'USED', productName: '包时' },
    { operatedAt: dateTime('2026-12-07T00:00:00'), amount: 100, status: 'USED', productName: '包时' }], null);
assert.deepEqual(natural.shifts[0].amounts, [null, 10, null, null, null, null, null]);
const newSale = { sourceRecordId: '1', sourceHash: 'v2', occurredAt: '2026-12-06T20:00:00+08:00',
  capturedAt: '2026-12-07 09:00:00', categoryName: '饮品', amount: 20 };
const facts = dailyReportShiftFacts([shift, night], [
  { operatedAt: dateTime('2026-12-06T21:00:00'), amount: 30, status: 'USED', productName: '包时' },
  { operatedAt: dateTime('2026-12-07T01:00:00'), amount: 100, status: 'USED', productName: '正常标题', product: { isBrush: true } }
], [
  newSale,
  { ...newSale, sourceHash: 'v1', amount: 35, capturedAt: '2026-12-06 20:05:00' },
  { ...newSale, sourceRecordId: '2', amount: 50, isAllRefund: true }
]);
assert.deepEqual(facts.shifts.map((entry) => entry.amounts.slice(1, 3)), [[null, 20], [30, 0]]);
assert.deepEqual(facts.productReferences, [{ recordId: '1', hash: 'v2' }]);
const overlap = dailyReportShiftFacts([shift, { ...night, shiftStartedAt: dateTime('2026-12-06T20:00:00') }], [
  { operatedAt: dateTime('2026-12-06T20:05:00'), amount: 30, status: 'USED', productName: '包时' }
], [newSale]);
assert.equal(overlap.hasAmbiguousSales, true);
assert.deepEqual(overlap.shifts.map((entry) => entry.amounts.slice(1, 3)), [[null, null], [null, null]]);
const moneyReport = {store:{name:'演示店'},date:'2026-12-18',visits:[],notes:[],shifts:[
  {label:'白班',handedOverAt:'a',productSales:394.2,amounts:[747,1626.34,null,null,0,null,null]},
  {label:'晚班',handedOverAt:'b',productSales:289.1,amounts:[88,734.12,null,null,48,null,null]}
]};
const summary=dailyIncome(moneyReport);
assert.equal(summary.income,3926.76);
assert.equal(summary.network,3195.46);
assert.deepEqual(summary.rows.at(-1)?.values,[2767.54,1159.22]);
assert.equal(summary.rows.find(r=>r.label==='饮品')?.amount,null);
assert.equal(summary.rows.find(r=>r.label==='商品合计')?.amount,683.30);
const single=dailyIncome({...moneyReport,shifts:[{label:'全天合计',handedOverAt:null,productSales:100,amounts:[10,20,35,15,0,null,null]}]});
assert.equal(single.income,130);
assert.equal(single.rows.find(r=>r.label==='其他商品')?.amount,50);
assert.equal(dailyIncome({...moneyReport,shifts:overlap.shifts}).income,null);
assert.equal(dailyIncome({...moneyReport,shifts:natural.shifts}).income,null);
const dailySvg = dailyReportSvg({
  store: { name: '测试 & 门店' }, date: '2026-12-06',
  shifts: [{ label: '白班', amounts: [1250, 0, null, null, null, null, null], handedOverAt: null }],
  visits: [{ label: '到店总人次', value: 30 }], notes: ['— 表示数据未确认']
});
assert.match(dailySvg, /测试 &amp; 门店/);
assert.match(dailySvg, /¥1,250.00/);
assert.match(dailySvg, /¥0.00/);
assert.match(dailySvg, /<text[^>]*>—<\/text>/);
const weeklySvg = managementReportSvg('WEEK', {
  store: { name: '甲店' }, startDate: '2026-11-29', endDate: '2026-12-05',
  rankings: [{ label: '美团团购前 5', rows: ranked.meituan, note: null, unit: '份' }]
});
assert.match(weeklySvg, /2026-11-29 至 2026-12-05/);
assert.match(weeklySvg, /2份/);
async function verifyDelivery() {
  const config = new ConfigService({ WECOM_WEBHOOK_SECRET: 'local-regression-fixture' });
  const archived = {
    generatedAt: new Date('2026-12-10T02:00:00Z'),
    payload: { machineCount: 1, groups: [], manualNote: 'keep' },
    resynced: false
  };
  let resyncFound = false;
  const claims = new Set<string>();
  const deliveries: string[] = [];
  let sends = 0;
  let encrypted = '';
  const updatedAt=new Date();
  const results: Array<{status:string;retryAt?:Date|null}>=[];
  let claimRetry=true;
  let retryRows:unknown[]=[];

  const prisma = {
    v2Store: { findFirst: async () => ({ id: 'demo' }), count:async()=>1 },
    v2OperationsReport: {
      findUnique: async () => archived,
      findFirst: async ({ where }: { where: { storeId: string; generatedAt: { lte: Date } } }) => {
        assert.equal(where.storeId, 'demo');
        assert.equal(where.generatedAt.lte, archived.generatedAt);
        return resyncFound ? { id: 'earlier' } : null;
      }
    },
    v2WecomWebhookConfig: { findFirst: async () => ({ webhookEncrypted: encrypted,updatedAt,enabled:true,name:"演示群" }) },
    v2WecomPushLog: {
      createMany: async ({ data: [claim] }: { data: { id: string; reportType: string }[] }) => {
        if (claims.has(claim.id)) return { count: 0 };
        claims.add(claim.id);
        deliveries.push(claim.reportType);
        return { count: 1 };
      },
      findMany:async()=>retryRows,
      updateMany:async()=>({count:claimRetry?1:0}),
      update:async({data}:{data:{status:string;retryAt?:Date|null}})=>results.push(data)
    }
  } as unknown as PrismaService;
  const operations = new V2OperationsService(prisma, config);
  const reports = new V2OperationsReportService(prisma, config, operations, new V2UsageAnalyticsService(prisma, config));
  Object.defineProperty(reports, 'chinaToday', { value: () => '2026-12-06' });
  const actor = { roles: [], accessibleStoreIds: ['demo'] } as unknown as CurrentUser;
  const oldReport = () => reports.weekly('demo', '2026-11-29', actor);
  assert.equal((await oldReport() as Record<string, unknown>).usageReview, false);
  resyncFound = true;
  const reviewed = await oldReport() as Record<string, unknown>;
  assert.equal(reviewed.usageReview, true);
  assert.equal(reviewed.pricingEligible, false);
  assert.equal(reviewed.manualNote, 'keep');
  assert.deepEqual(archived.payload, { machineCount: 1, groups: [], manualNote: 'keep' });
  const week = reports['weekPeriod']();
  assert.deepEqual([week.start, week.end, week.previousStart, week.previousEnd],
    ['2026-11-29', '2026-12-05', '2026-11-22', '2026-11-28']);
  const legacy = reports['weekPeriod']('2026-11-23', true);
  assert.deepEqual([legacy.start, legacy.end], ['2026-11-23', '2026-11-29']);
  const month = reports['monthPeriod']('2026-11');
  assert.deepEqual([month.start, month.end], ['2026-11-01', '2026-11-30']);

  encrypted = operations['encryptSecret']('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=local-fixture');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const { image } = JSON.parse(String(init?.body));
    assert.equal(Buffer.from(image.base64, 'base64').subarray(1, 4).toString(), 'PNG');
    sends++;
    return Response.json({ errcode: 0 });
  };
  try {
    const snapshot = { store: { name: '甲店' }, startDate: week.start, endDate: week.end };
    await Promise.all([
      operations.sendManagementReport('store', 'WEEK', week.key, snapshot),
      operations.sendManagementReport('store', 'WEEK', week.key, snapshot)
    ]);
    await operations.sendManagementReport('store', 'MONTH', month.key, snapshot);
    assert.deepEqual(deliveries, ['WEEK', 'MONTH']);
    assert.equal(sends, 2);
    const view=await operations.previewManagement('store','admin','WEEK',week.key,snapshot);
    assert.match(view.image,/^data:image\/png;base64,/);
    assert.equal(sends,2);
    await assert.rejects(operations.confirmManagement('other','admin',view.token),/预览过期/);
    await assert.rejects(operations.confirmManagement('store','other',view.token),/预览过期/);
    await operations.confirmManagement('store','admin',view.token);
    await assert.rejects(operations.confirmManagement('store','admin',view.token),/预览过期/);
    assert.equal(sends,3);
    globalThis.fetch=async()=>Response.json({errcode:40001});
    await assert.rejects(operations.sendManagementReport('store','WEEK','failed',snapshot),/40001/);
    assert.equal(results.at(-1)?.status,'FAILED');
    assert.ok(results.at(-1)?.retryAt);
    const retry={id:'retry',createdAt:updatedAt,storeIds:['store'],attempts:1,reportType:'WEEK',snapshot,
      config:{id:'management-store',updatedAt,enabled:true,scheduleEnabled:true,weeklyEnabled:true,webhookEncrypted:encrypted}};
    retryRows=[retry];
    claimRetry=false;
    const size=results.length;
    await operations.retryManagement();
    assert.equal(results.length,size);
    claimRetry=true;
    await operations.retryManagement();
    assert.ok(results.at(-1)?.retryAt);
    retry.attempts=2;
    await operations.retryManagement();
    assert.equal(results.at(-1)?.retryAt,null);
    assert.equal(results.length,size+2);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

void verifyDelivery().then(() => {
  console.log('Operations report rankings, periods, rasterization and delivery claims passed');
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

const reportedHours = (current: number) => ({
  machineCount: 2,
  groups: [{ metrics: [{ code: 'SESSION_HOURS', current }] }]
});
assert.equal(exceedsPeriodCapacity(reportedHours(1440), '2026-11-01', '2026-11-30'), false);
const legacyHours = reportedHours(1440.01);
assert.equal(exceedsPeriodCapacity(legacyHours, '2026-11-01', '2026-11-30'), true);
assert.equal(legacyHours.groups[0].metrics[0].current, 1440.01);

const hourFixture = {
  store: { name: '示例' }, startDate: '2026-11-01', endDate: '2026-11-30',
  previousStartDate: '2026-10-01', previousEndDate: '2026-10-31',
  machineCount: 2, previousMachineCount: 1,
  groups: [{ label: '上机', metrics: [
    metric('SESSION_HOURS', '上机时长', 'HOURS', 500000, 1440, null),
    metric('HOURS_PER_MACHINE_DAY', '单台日均', 'HOURS', 21, 24, null),
    metric('HOURS_PER_SESSION', '每人次', 'HOURS', 5, 2, null),
    metric('UTILIZATION_RATE', '上机率', 'PERCENT', 0.5, 1, null),
    metric('SESSION_COUNT', '人次', 'COUNT', 201, 202, null)
  ] }]
};
const safeHours = guardReportHours(hourFixture);
for (const item of safeHours.groups[0].metrics.slice(0, 4)) {
  assert.equal(item.previous, null);
  assert.equal(item.changeRate, null);
  assert.notEqual(item.current, null);
}
assert.equal(safeHours.groups[0].metrics[4].previous, 201);
assert.equal(hourFixture.groups[0].metrics[0].previous, 500000);
assert.deepEqual(guardReportHours(safeHours), safeHours);
const protectedImage = managementReportSvg('MONTH', hourFixture);
assert.match(protectedImage, /上期上机时长待核/);
assert.doesNotMatch(protectedImage, /500,?000/);
assert.equal(guardReportHours({ ...hourFixture, machineDays: 59 }).groups[0].metrics[0].current, null);
assert.equal(exceedsPeriodCapacity(reportedHours(-1), '2026-11-01', '2026-11-30'), true);
assert.equal(exceedsPeriodCapacity(reportedHours(NaN), '2026-11-01', '2026-11-30'), true);
assert.equal(exceedsPeriodCapacity({ ...hourFixture, previousMachineCount: 1,
  groups: [{ metrics: [{ code: 'SESSION_HOURS', previous: 744 }] }] }, '2026-10-01', '2026-10-31', 'previous'), false);

const brush = brushPolicy([{ platform: 'MEITUAN', externalProductId: 'X', name: '正常标题新会员' }]);
const bucket = { platform: 'MEITUAN', externalProductId: 'X', productName: '正常标题新会员', channel: 'MEITUAN',
  count: 2, amountCents: 1025, packageType: 'NET_FEE' as const };
const products = [bucket, { ...bucket, platform: 'DOUYIN', channel: 'DOUYIN' },
  { ...bucket, productName: '通宵', packageType: 'PACKAGE_TIME' as const, amountCents: 5000 }];
const rawOta = { ...summarizeOta(products), byProduct: products };
const reportSource = { ota: rawOta, members: { onlineNew: 4 } };
const filtered = filterReportSource(reportSource, brush);
assert.equal(filtered.ota.total, 10.25);
assert.equal(filtered.ota.packages.NET_FEE.count, 2);
assert.deepEqual(filtered.ota.packages.NET_FEE.channels, { DOUYIN: 10.25 });
assert.equal(filtered.ota.packages.PACKAGE_TIME.amount, 0);
assert.equal(filtered.members.onlineNew, 2);
assert.equal(reportSource.ota.total, 70.5);
assert.equal(brush.excludes({ ...bucket, externalProductId: '' }), true);
assert.equal(brush.excludes({ ...bucket, platform: 'DOUYIN' }), false);
assert.throws(() => filterReportSource({ ...reportSource, ota: { ...rawOta, byProduct: [] } }, brush));
assert.throws(() => filterReportSource({ ...reportSource, ota: { ...rawOta, byProduct: undefined } }, brush));
const flagged = brush.mark({ ...bucket, product: null, status: 'USED', amount: 10.25, operatedAt: dateTime('2026-12-06T20:00:00') });
assert.equal(dailyCalendarFacts(dateTime('2026-12-06T00:00:00'), dateTime('2026-12-07T00:00:00'),
  null, [flagged, { ...flagged, product: null, amount: 30 }], null).shifts[0].amounts[1], 30);
const original = {
  manualNote: 'keep',
  groups: [{ metrics: [['NET_FEE_INCOME', 170.5], ['MAIN_REVENUE', 190.5], ['TOTAL_REVENUE', 200.5],
    ['SESSION_HOURS', 15], ['NEW_ONLINE_MEMBER_COUNT', 4], ['NET_FEE_CONSUMPTION', 100],
    ['RECHARGE_CONSUMPTION_RATE', 1.21]].map(([code, value]) =>
      metric(String(code), String(code), 'CURRENCY', Number(value), Number(value), null)) }],
  groupPurchase: (['NET_FEE', 'PACKAGE_TIME'] as const).map(code => ({
    code, previousAmount: rawOta.packages[code].amount, currentAmount: rawOta.packages[code].amount,
    channels: rawOta.packages[code].channels, percentage: null, changeRate: 0 })),
  incomeComposition: [{ code: 'X_INCOME', label: 'X收入', amount: 120, percentage: null },
    { code: 'CASH', label: '现金', amount: 10, percentage: null }]
};
const inputs = { current: { products, machineDays: 100 }, previous: { products, machineDays: 90 } };
const visible = projectBrushReport(original, brush, inputs, true);
assert.deepEqual(visible.groups[0].metrics.map(m => m.current), [110.25, 130.25, 140.25, 15, 2, 100, 1.1]);
assert.deepEqual(visible.groups[0].metrics.map(m => m.previous), visible.groups[0].metrics.map(m => m.current));
assert.equal(visible.incomeComposition.find(item => item.code === 'MEITUAN')?.amount, 0);
assert.equal(visible.groupPurchase[0].changeRate, 0);
assert.equal(visible.groupPurchase[0].percentage, 10.25 / 110.25);
assert.equal(original.groupPurchase[0].currentAmount, 20.5);
assert.equal(projectBrushReport(visible, brush, inputs, false).groups[0].metrics[0].current, 110.25);
assert.equal(projectBrushReport(visible, brushPolicy([]), inputs, false).groups[0].metrics[0].current, 170.5);
const unknown = projectBrushReport(original, brush, { ...inputs, previous: { products: [], machineDays: 0 } }, true);
assert.equal(unknown.otaReview, true);
assert.equal(unknown.groups[0].metrics[0].previous, null);
assert.equal(unknown.groups[0].metrics[0].current, 110.25);
assert.equal(unknown.groupPurchase[0].changeRate, null);

assert.equal(dailyReportShiftFacts([shift], [flagged], null).shifts[0].amounts[1], 0);
assert.equal(dailyReportShiftFacts([shift], [], null).shifts[0].amounts[1], null);

// The morning belongs to the preceding overnight shift, including early sales
// but excluding the first sale of the next shift at the handover timestamp.
const handoverTime = dateTime('2026-12-07T09:05:00');
assert.equal(handoverAttempt(dateTime('2026-12-07T09:04:59'), '2026-12-07', handoverTime), null);
assert.equal(handoverAttempt(handoverTime, '2026-12-07', handoverTime), 0);
assert.equal(handoverAttempt(dateTime('2026-12-07T09:30:00'), '2026-12-07', handoverTime), 20);
assert.equal(handoverAttempt(dateTime('2026-12-07T11:58:00'), '2026-12-07', handoverTime), 165);
assert.equal(handoverAttempt(dateTime('2026-12-07T12:00:00'), '2026-12-07', handoverTime), null);
assert.equal(handoverAttempt(dateTime('2026-12-08T09:05:00'), '2026-12-07', handoverTime), null);
const nightSales = [
  { ...newSale, occurredAt: '2026-12-06 23:59:59', categoryName: '饮品', amount: 12 },
  { ...newSale, occurredAt: '2026-12-07 00:00:00', categoryName: '简餐', amount: 18, sourceRecordId: 'B' },
  { ...newSale, occurredAt: '2026-12-07 08:59:59', categoryName: '主食', amount: 10, sourceRecordId: 'C' },
  { ...newSale, occurredAt: '2026-12-07 09:00:00', amount: 50, sourceRecordId: 'D' }
];
const overnight = { ...night, productSales: 40 };
const missing = dailyReportShiftFacts([overnight], [], nightSales.slice(0, 1));
const complete = dailyReportShiftFacts([overnight], [], nightSales);
assert.equal(missing.productChecks[0].actual, 12);
assert.equal(missing.shifts[1].amounts[2], null);
assert.deepEqual(complete.shifts[1].amounts.slice(2, 4), [12, 28]);
assert.deepEqual(complete.productChecks, []);
const partialDay = { store: { name: '示例' }, date: '2026-12-06', shifts: [missing.shifts[1]], visits: [], notes: ['保留'] };
const fixedDay = fillMissingProducts(partialDay, { ...partialDay, shifts: [complete.shifts[1]] });
assert.equal(pendingProducts(partialDay), true);
assert.equal(pendingProducts(fixedDay), false);
assert.deepEqual(fixedDay.shifts[0].amounts.slice(2, 4), [12, 28]);
assert.equal(fixedDay.notes[0], '保留');
assert.equal(partialDay.shifts[0].amounts[2], null);

async function verifyHandoverScheduler() {
  let attempts = 0;
  const db = {
    v2ShiftRevenueSnapshot: { findMany: async ({ where }: { where: { store: { status: { notIn: string[] } } } }) => {
      assert.deepEqual(where.store.status.notIn, ['CLOSED', 'PREPARING']);
      return [{ ...overnight, externalStoreId: 'shop', handedOverAt: handoverTime,
        store: { dataSource: { externalStoreId: 'SHOP' } } }];
    } },
    v2Store: { findFirst: async () => ({ id: 'demo' }) },
    v2OperationsReport: { upsert: async () => { saves++; } }
  } as unknown as PrismaService;
  const config = new ConfigService();
  const ops = new V2OperationsService(db, config);
  Object.defineProperty(ops, 'runCollectorTask', { value: async (module: string, day: string, key: string, store: string) => {
    assert.equal(module, 'handover_products');
    assert.equal(day, '2026-12-07');
    assert.equal(store, 'SHOP');
    assert.match(key, /^handover:/);
    attempts++;
  } });
  for (const time of ['09:05:00', '09:10:00', '09:30:00'])
    await ops.captureMorningProducts('2026-12-07', dateTime('2026-12-07T' + time));
  assert.equal(attempts, 2);
  Object.defineProperty(ops, 'fetchCollector', { value: async () => ({
    handoverSnapshot: { through: '2026-12-07 09:30:00' }, rows: nightSales
  }) });
  await ops.captureMorningProducts('2026-12-07', dateTime('2026-12-07T10:06:00'));
  assert.equal(attempts, 2);
  let saves = 0, sends = 0;
  const service = new V2OperationsReportService(db, config, ops, new V2UsageAnalyticsService(db, config));
  let response: typeof fixedDay = partialDay;
  Object.defineProperty(service, 'pendingManagementGroups', { value: async () => [{ id: 'test', storeId: 'demo' }] });
  Object.defineProperty(service, 'dailySnapshot', { value: async () => ({ report: response }) });
  Object.defineProperty(ops, 'sendDailyManagementReport', { value: async () => { sends++; } });
  await service['scheduleDaily']('10:00');
  assert.deepEqual([saves, sends], [0, 0]);
  response = fixedDay;
  await service['scheduleDaily']('10:02');
  assert.deepEqual([saves, sends], [1, 1]);
  response = partialDay;
  await service['scheduleDaily']('12:00');
  assert.deepEqual([saves, sends], [2, 2]);
}
void verifyHandoverScheduler().catch(error => { console.error(error); process.exitCode = 1; });

const reversed = { ...night, storeShift: { name: '白班' } };
const reversedDay = { ...shift, storeShift: { name: '晚班' } };
const corrected = dailyHandoverWindow([priorNight, reversedDay, reversed], '2026-12-06', '2026-12-07', '09:00');
assert.equal(corrected.relabeled, true);
assert.equal(corrected.end.actual, true);
assert.deepEqual(corrected.shifts.map(row => row.storeShift?.name), ['白班', '晚班']);
assert.equal(reversed.storeShift.name, '白班');

const refundedSale = { ...newSale, orderId: 'o1', productName: '茶', orderStatus: '2', isAllRefund: true };
const refund = { orderId: 'o1', productName: '茶', categoryName: '饮品', sourceRecordId: 'r1', refundId: 'rf',
  sourceHash: 'refund-hash', status: '3', amount: '20.00', paidAt: newSale.occurredAt,
  initiatedAt: '2026-12-06 20:59:00', refundedAt: '2026-12-06 21:00:00', capturedAt: '2026-12-07 08:00:00' };
const splitShifts = [{ ...shift, productSales: 20 }, { ...night, productSales: -20 }];
const split = dailyReportShiftFacts(splitShifts, [], [refundedSale], [refund, refund]);
assert.deepEqual(split.productChecks, []);
assert.deepEqual(split.shifts.map(row => row.amounts[2]), [20, -20]);
assert.equal(split.productReferences[1].hash, refund.sourceHash);
for (const invalid of [{ status: '1' }, { orderId: 'wrong' }, { amount: '19' }, { refundedAt: '' }])
  assert.equal(dailyReportShiftFacts(splitShifts, [], [refundedSale], [{ ...refund, ...invalid }]).productChecks.length, 2);
assert.equal(dailyReportShiftFacts(splitShifts, [], [refundedSale, { ...refundedSale, sourceRecordId: 'other' }], [refund]).productChecks.length, 2);

const exclude = dailyProductFilter(['a', 'b', 'c'], [
  { name: '严选', externalCategoryId: 'a' }, { name: '零食', externalCategoryId: 'b' },
  { name: '跑腿', externalCategoryId: 'c' }, { name: '饮品', externalCategoryId: 'd' }
]);
const basket = ['严选', '零食', '跑腿', '饮品', '其他'].map((categoryName, index) => ({
  ...newSale, categoryName, amount: 4, sourceRecordId: String(index), externalCategoryId: index === 4 ? 'e' : null
}));
const filteredDay = dailyReportShiftFacts([shift], [], basket, [], exclude);
assert.deepEqual(filteredDay.productChecks, []);
assert.equal(filteredDay.shifts[0].productSales, 8);
assert.deepEqual(filteredDay.shifts[0].amounts.slice(2), [4, 0, 0, null, null]);
const displayed = dailyIncome({ ...partialDay, shifts: [filteredDay.shifts[0]] });
assert.equal(displayed.rows.find(row => row.label === '其他商品')?.amount, 4);
assert.equal(dailyReportShiftFacts([shift], [], basket.slice(1), [], exclude).shifts[0].productSales, null);
assert.equal(dailyCalendarFacts(shift.shiftStartedAt, shift.shiftEndedAt, shift, [], basket, exclude).shifts[0].productSales, 8);
assert.equal(exclude({ ...newSale, categoryName: '严选', externalCategoryId: 'e' }), false);
assert.deepEqual(dailyReportShiftFacts(splitShifts, [], [{ ...refundedSale, externalCategoryId: 'a' }], [refund], exclude)
  .shifts.map(row => row.productSales), [0, 0]);
const oldDay = { ...partialDay, shifts: [dailyReportShiftFacts([shift], [], basket).shifts[0]] };
assert.equal(fillMissingProducts(oldDay, { ...partialDay, shifts: filteredDay.shifts }, true).shifts[0].productSales, 8);
assert.equal(oldDay.shifts[0].productSales, 20);
