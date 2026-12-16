import assert from 'node:assert/strict';
import { seatReport } from './seat-insights';
import type { V2UsageAnalytics } from './v2-usage-analytics.service';
import { buildUsageStrategies } from './usage-analytics-strategy';

const start = '2026-11-01',
  end = '2026-11-07',
  externalStoreId = 'DEMO';
const machines = [20, 50, 55, 60, 60].map((utilizationRate, i) => ({
  machineNumber: String(i),
  areaName: '大厅',
  configured: true,
  utilizationRate,
  usageHours: 12,
  feeConsumption: 35,
  sessionCount: 20
}));
const usage = {
  externalStoreId,
  start,
  end,
  coverageDays: machines.map((m) => m.machineNumber).concat(['5', '6']),
  machines
} as unknown as V2UsageAnalytics;
const data = {
  externalStoreId,
  start,
  end,
  contractVersion: '1.0',
  ruleVersion: 'seat-v1',
  sessionDays: 7,
  salesDays: 7,
  diningLines: 35,
  matchedLines: 30,
  rows: machines.map((m, i) => ({
    machine: m.machineNumber,
    starts: [20, ...Array(23).fill(0)],
    members: 15,
    memberSessions: 20,
    repeat: 2,
    regular: 1,
    preferred: 0,
    short: i === 0 ? 6 : 0,
    minutes: 700,
    diningSessions: i === 4 ? 0 : 6,
    food: i === 4 ? 0 : 6,
    drink: 0,
    firstMinutes: i === 4 ? null : 12,
    products: [],
    secret: 'omitted'
  }))
};
const run = () => seatReport(data, usage, externalStoreId, start, end);
assert.equal(run().rows[0].advice.length, 2);
assert.equal(
  run().rows.find((r) => r.machine === '4')?.advice[0].title,
  '核查餐饮下单体验'
);
assert(!JSON.stringify(run()).includes('omitted'));
data.salesDays = 5;
assert.equal(run().rows.find((r) => r.machine === '4')?.advice.length, 0);
data.sessionDays = 6;
assert(run().rows.every((r) => !r.advice.length));
data.sessionDays = 7;
machines[0].areaName = '单独区域';
assert.equal(run().rows.find((r) => r.machine === '0')?.peerRate, null);
assert.throws(() => seatReport(data, usage, 'OTHER', start, end), /范围/);
const normal = {
  seatRate: 40,
  repeatRate: 20,
  averageStayHours: 4,
  feePerVisitor: 45
};
assert(
  !buildUsageStrategies(
    { ...normal, peakHour: 12, lowWindow: null, topAreaShare: 20 },
    normal,
    true
  ).some((a) => a.code === 'OFF_PEAK_ACQUISITION')
);
console.log('Seat profile and recommendation checks passed');
