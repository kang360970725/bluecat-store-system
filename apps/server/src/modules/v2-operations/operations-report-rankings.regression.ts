import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../database/prisma.service';
import { V2OperationsReportService } from './v2-operations-report.service';
import { V2UsageAnalyticsService } from './v2-usage-analytics.service';
import { V2OperationsService } from './v2-operations.service';
import { dailyReportSvg, managementReportSvg } from './management-report-image';
import { dailyCalendarFacts, dailyHandoverWindow, dailyReportShiftFacts, isCalendarSettlement } from './daily-report-facts';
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
  const claims = new Set<string>();
  const deliveries: string[] = [];
  let sends = 0;
  let encrypted = '';
  const prisma = {
    v2WecomWebhookConfig: { findFirst: async () => ({ webhookEncrypted: encrypted }) },
    v2WecomPushLog: {
      createMany: async ({ data: [claim] }: { data: { id: string; reportType: string }[] }) => {
        if (claims.has(claim.id)) return { count: 0 };
        claims.add(claim.id);
        deliveries.push(claim.reportType);
        return { count: 1 };
      },
      update: async () => undefined
    }
  } as unknown as PrismaService;
  const operations = new V2OperationsService(prisma, config);
  const reports = new V2OperationsReportService(prisma, config, operations, new V2UsageAnalyticsService(prisma, config));
  Object.defineProperty(reports, 'chinaToday', { value: () => '2026-12-06' });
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
