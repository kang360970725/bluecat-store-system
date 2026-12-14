import { BadRequestException } from '@nestjs/common';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const BUCKET_SECONDS = [60, 300, 3600] as const;
export type BucketSeconds = (typeof BUCKET_SECONDS)[number];

export function deviceRetentionPolicy(env: NodeJS.ProcessEnv) {
  function whole(name: string, fallback: number, min: number, max: number) {
    const raw = env[`DEVICE_MONITOR_${name}`];
    const value = raw === undefined ? fallback : Number(raw);
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(
        `DEVICE_MONITOR_${name} must be an integer between ${min} and ${max}`
      );
    }
    return value;
  }
  const policy = {
    hotMinutes: whole('HOT_MINUTES', 20, 5, 60),
    minuteHours: whole('MINUTE_HOURS', 48, 1, 168),
    fiveMinuteDays: whole('FIVE_MINUTE_DAYS', 30, 2, 90),
    hourlyDays: whole('HOURLY_DAYS', 180, 3, 365),
    captureDays: whole('CAPTURE_DAYS', 7, 1, 30),
    summaryDays: whole('CAPTURE_SUMMARY_DAYS', 90, 2, 365),
    dailyAnomalyLimit: whole('DAILY_ANOMALY_LIMIT', 12, 1, 48),
    cleanupBatch: whole('CLEANUP_BATCH', 2000, 100, 10000)
  };
  if (
    policy.hotMinutes > policy.minuteHours * 60 ||
    policy.minuteHours > policy.fiveMinuteDays * 24 ||
    policy.fiveMinuteDays > policy.hourlyDays ||
    policy.captureDays > policy.summaryDays
  )
    throw new Error('Invalid device retention tier order');
  return policy;
}

export type DeviceRetentionPolicy = ReturnType<typeof deviceRetentionPolicy>;
export function historyRange(raw?: string) {
  if (raw === undefined || raw === 'live') return 'live';
  if (raw === 'day' || raw === 'week' || raw === 'month' || raw === 'long')
    return raw;
  throw new BadRequestException('不支持的设备历史范围');
}
export type DeviceHistoryRange = ReturnType<typeof historyRange>;
