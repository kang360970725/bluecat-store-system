import type {
  DeviceMonitorCurveMetric,
  DeviceMonitorPoint
} from '@bluecat/shared';
import type { Prisma } from '@prisma/client';
import type { BucketSeconds } from './device-retention-policy';

type Summary = [sum: number, count: number, minimum: number, maximum: number];
export type DeviceRollup = {
  n: number;
  m: Record<string, Summary>;
  sent?: number;
  failed?: number;
};
const curveKeys = Object.keys({
  cpuPercent: true,
  memoryPercent: true,
  gpuUsagePercent: true,
  gpuTemperatureC: true,
  vramUsedPercent: true,
  gpuPowerWatts: true
} satisfies Record<
  DeviceMonitorCurveMetric,
  true
>) as DeviceMonitorCurveMetric[];
const detailKeys = [
  'gatewayRttMs',
  'publicTcpConnectMs',
  'downloadBps',
  'uploadBps'
] as const;
const number = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function sampleStats(raw: Prisma.InputJsonObject): DeviceRollup {
  const point = raw as DeviceMonitorPoint['payload'] & {
    network?: { gatewaySentDelta?: number; gatewayFailedDelta?: number };
    minima?: Partial<Record<DeviceMonitorCurveMetric, number>>;
    metricCounts?: Partial<Record<DeviceMonitorCurveMetric, number>>;
  };
  const m: DeviceRollup['m'] = {};
  for (const key of curveKeys) {
    const value = point[key];
    if (!number(value)) continue;
    const high = point.peaks?.[key];
    const low = point.minima?.[key];
    const reportedCount = point.metricCounts?.[key];
    const count =
      number(reportedCount) &&
      Number.isInteger(reportedCount) &&
      reportedCount >= 1 &&
      reportedCount <= 60
        ? reportedCount
        : 1;
    m[key] = [
      value * count,
      count,
      number(low) ? Math.min(low, value) : value,
      number(high) ? Math.max(value, high) : value
    ];
  }
  for (const key of detailKeys) {
    const value = point.network?.[key];
    if (number(value)) m[key] = [value, 1, value, value];
  }
  const sent = point.network?.gatewaySentDelta;
  const failed = point.network?.gatewayFailedDelta;
  return {
    n: 1,
    m,
    ...(number(sent) && number(failed) && sent >= failed
      ? { sent, failed }
      : {})
  };
}

export function combineRollup(target: DeviceRollup, row: DeviceRollup): void {
  target.n += row.n;
  for (const [key, values] of Object.entries(row.m)) {
    const current = target.m[key];
    target.m[key] = current
      ? [
          current[0] + values[0],
          current[1] + values[1],
          Math.min(current[2], values[2]),
          Math.max(current[3], values[3])
        ]
      : values;
  }
  target.sent = (target.sent ?? 0) + (row.sent ?? 0);
  target.failed = (target.failed ?? 0) + (row.failed ?? 0);
}

export function historyPoint(
  at: Date,
  seconds: BucketSeconds | number,
  stats: DeviceRollup
): DeviceMonitorPoint {
  const payload: DeviceMonitorPoint['payload'] = {
    intervalSeconds: seconds,
    peaks: {},
    minima: {},
    metricCounts: {},
    sampleCount: stats.n,
    network: {}
  };
  for (const key of curveKeys) {
    const metric = stats.m[key];
    if (!metric) continue;
    payload[key] = metric[0] / metric[1];
    payload.peaks![key] = metric[3];
    payload.minima![key] = metric[2];
    payload.metricCounts![key] = metric[1];
  }
  for (const key of detailKeys) {
    const metric = stats.m[key];
    if (metric) payload.network![key] = metric[0] / metric[1];
  }
  if (stats.sent) {
    payload.network!.gatewayProbeCount = stats.sent;
    payload.network!.gatewayProbeLossPercent =
      (100 * (stats.failed ?? 0)) / stats.sent;
  }
  return { at: at.toISOString(), kind: 'normal', captureId: '', payload };
}
