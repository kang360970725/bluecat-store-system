import { BadRequestException } from '@nestjs/common';
import type { DeviceSample } from './device-telemetry-store';

export const FRAME_SLOT_SECONDS = 10;
const binsLimit = 250;
type Bins = Record<string, number>;
type FrameStats = {
  application: string;
  frames: number;
  durationMs: number;
  maxMs: number;
  bins: Bins;
};
export type DeviceFrameWindow = FrameStats & {
  diagnosticId: string;
  slot: number;
};

function measure(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  );
}

export function readFrameWindows(raw: unknown): DeviceFrameWindow[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 6)
    throw new BadRequestException('帧采集批次无效');
  return raw.map((value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new BadRequestException('帧窗口无效');
    const { diagnosticId, slot, application, frames, durationMs, maxMs, bins } =
      value as Record<string, unknown>;
    if (
      typeof diagnosticId !== 'string' ||
      !/^[a-z0-9-]{1,64}$/i.test(diagnosticId) ||
      !measure(slot, 0, 29) ||
      !Number.isInteger(slot) ||
      typeof application !== 'string' ||
      !application ||
      application.length > 100 ||
      !measure(frames, 1, 20_000) ||
      !Number.isInteger(frames) ||
      !measure(durationMs, 0.1, 60_000) ||
      !measure(maxMs, 0.1, 10_000) ||
      maxMs > durationMs ||
      typeof bins !== 'object' ||
      !bins ||
      Array.isArray(bins)
    )
      throw new BadRequestException('帧窗口字段无效');
    const entries = Object.entries(bins);
    if (
      entries.length > binsLimit ||
      entries.some(
        ([key, count]) =>
          !/^\d{1,3}$/.test(key) ||
          String(Number(key)) !== key ||
          +key < 1 ||
          +key > binsLimit ||
          !measure(count, 1, frames) ||
          !Number.isInteger(count)
      ) ||
      entries.reduce((total, [, count]) => total + Number(count), 0) !== frames
    ) {
      throw new BadRequestException('帧时间直方图无效');
    }
    return {
      diagnosticId,
      slot,
      application,
      frames,
      durationMs,
      maxMs,
      bins: Object.fromEntries(entries) as Bins
    };
  });
}

function percentile(bins: Bins, frames: number, ratio: number) {
  let needed = Math.ceil(frames * ratio);
  for (let step = 1; step <= binsLimit; step++) {
    needed -= bins[step] ?? 0;
    if (needed <= 0) return step;
  }
  return binsLimit;
}

type ReportSession = {
  startedAt: Date;
  stoppedAt: Date | null;
  expiresAt: Date;
};
type ReportPoint = Pick<DeviceSample, 'at' | 'payload'>;
export function frameReport(
  session: ReportSession,
  windows: { slot: number; payload: unknown }[],
  points: ReportPoint[],
  now: Date
) {
  const end = session.stoppedAt ?? session.expiresAt;
  const state =
    now < end ? 'recording' : +now - +end < 20_000 ? 'finalizing' : 'complete';
  const byGame = new Map<string, FrameStats & { windows: number }>();
  const worst = windows
    .map(({ slot, payload }) => {
      const stats = payload as FrameStats;
      const aggregate = byGame.get(stats.application) ?? {
        application: stats.application,
        frames: 0,
        durationMs: 0,
        maxMs: 0,
        bins: {},
        windows: 0
      };
      aggregate.frames += stats.frames;
      aggregate.durationMs += stats.durationMs;
      aggregate.maxMs = Math.max(stats.maxMs, aggregate.maxMs);
      aggregate.windows++;
      for (const [bin, count] of Object.entries(stats.bins))
        aggregate.bins[bin] = (aggregate.bins[bin] ?? 0) + count;
      byGame.set(stats.application, aggregate);

      const at = new Date(
        +session.startedAt + slot * FRAME_SLOT_SECONDS * 1000
      );
      const host = points.filter(
        (point) =>
          +point.at >= +at && +point.at < +at + FRAME_SLOT_SECONDS * 1000
      );
      const peak = (key: 'cpuPercent' | 'gpuTemperatureC') => {
        const values = host
          .map(({ payload: values }) => values[key])
          .filter((value): value is number => typeof value === 'number');
        return values.length ? Math.max(...values) : null;
      };
      return {
        at,
        application: stats.application,
        p99Ms: percentile(stats.bins, stats.frames, 0.99),
        maxMs: stats.maxMs,
        cpuPercent: peak('cpuPercent'),
        gpuTemperatureC: peak('gpuTemperatureC')
      };
    })
    .sort((a, b) => b.p99Ms - a.p99Ms || b.maxMs - a.maxMs)
    .slice(0, 3);

  return {
    state,
    startedAt: session.startedAt,
    endedAt: end,
    receivedWindows: windows.length,
    expectedWindows: Math.ceil((+end - +session.startedAt) / 10_000),
    hostSamples: points.length,
    games: [...byGame.values()].map(({ bins, ...stats }) => ({
      application: stats.application,
      frames: stats.frames,
      windows: stats.windows,
      avgFps: Math.round((stats.frames * 10000) / stats.durationMs) / 10,
      p95Ms: percentile(bins, stats.frames, 0.95),
      p99Ms: percentile(bins, stats.frames, 0.99),
      maxMs: stats.maxMs
    })),
    worst
  };
}
