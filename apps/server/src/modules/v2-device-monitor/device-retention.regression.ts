import assert from 'node:assert/strict';
import { deviceRetentionPolicy, historyRange } from './device-retention-policy';
import {
  combineRollup,
  historyPoint,
  sampleStats,
  type DeviceRollup
} from './device-rollup';

const state: DeviceRollup = { n: 0, m: {} };
combineRollup(
  state,
  sampleStats({
    cpuPercent: 10,
    peaks: { cpuPercent: 39 },
    minima: { cpuPercent: 2 },
    metricCounts: { cpuPercent: 8 },
    network: { gatewaySentDelta: 4, gatewayFailedDelta: 1 }
  })
);
combineRollup(
  state,
  sampleStats({
    cpuPercent: 50,
    peaks: { cpuPercent: 83 },
    metricCounts: { cpuPercent: 2 },
    network: { gatewaySentDelta: 6, gatewayFailedDelta: 1 }
  })
);
combineRollup(
  state,
  sampleStats({
    network: { gatewayProbeLossPercent: 70, gatewayProbeCount: 12 }
  })
);
const chart = historyPoint(new Date('2026-11-30T11:00:00Z'), 60, state);
assert.equal(chart.payload.cpuPercent, 18);
assert.equal(chart.payload.minima?.cpuPercent, 2);
assert.equal(chart.payload.peaks?.cpuPercent, 83);
assert.equal(chart.payload.metricCounts?.cpuPercent, 10);
assert.equal(chart.payload.network?.gatewayProbeLossPercent, 20);
assert.equal(chart.payload.network?.gatewayProbeCount, 10);
assert.equal(chart.payload.sampleCount, 3);
assert.equal(deviceRetentionPolicy({}).hourlyDays, 180);
assert.equal(
  deviceRetentionPolicy({ DEVICE_MONITOR_HOT_MINUTES: '30' }).hotMinutes,
  30
);
assert.throws(() =>
  deviceRetentionPolicy({
    DEVICE_MONITOR_CAPTURE_DAYS: '15',
    DEVICE_MONITOR_CAPTURE_SUMMARY_DAYS: '7'
  })
);
assert.throws(() => historyRange('unbounded'));
console.log('Device retention and weighted rollup regression checks passed');
