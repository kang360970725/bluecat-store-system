import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import Redis from 'ioredis';
import { PrismaService } from '../../database/prisma.service';
import {
  BUCKET_SECONDS,
  DAY,
  HOUR,
  MINUTE,
  deviceRetentionPolicy,
  type DeviceHistoryRange
} from './device-retention-policy';
import {
  combineRollup,
  historyPoint,
  sampleStats,
  type DeviceRollup
} from './device-rollup';

export type DeviceSample = {
  at: Date;
  kind: 'normal' | 'diagnostic' | 'anomaly';
  captureId: string;
  trigger?: string;
  payload: Prisma.InputJsonObject;
};
type Presence = { seen: number; version: string };
const PREFIX = 'bluecat:device:v2:';
const HOT_SCRIPT = `
local points = cjson.decode(ARGV[1])
for _, point in ipairs(points) do
  if redis.call('HSETNX', point.hot, point.tick, point.raw) == 1 then
    redis.call('PEXPIREAT', point.hot, point.hotExpiry)
    for _, bucket in ipairs(point.buckets) do
      local old = redis.call('GET', bucket.key)
      local next = old and cjson.decode(old) or { n = 0, m = {} }
      next.n = next.n + 1
      for metric, values in pairs(point.stats.m) do
        local existing = next.m[metric]
        if existing then
          existing[1] = existing[1] + values[1]
          existing[2] = existing[2] + values[2]
          existing[3] = math.min(existing[3], values[3])
          existing[4] = math.max(existing[4], values[4])
        else next.m[metric] = values end
      end
      next.sent = (next.sent or 0) + (point.stats.sent or 0)
      next.failed = (next.failed or 0) + (point.stats.failed or 0)
      redis.call('SET', bucket.key, cjson.encode(next))
      redis.call('PEXPIREAT', bucket.key, bucket.expires)
      redis.call('ZADD', KEYS[1], 'NX', bucket.due, bucket.key)
    end
  end
end
redis.call('SET', KEYS[2], ARGV[2], 'PX', ARGV[3])
return 1
`;
const ACK = `
if not redis.call('GET', KEYS[2]) or redis.call('GET', KEYS[2]) == ARGV[1] then
  return redis.call('ZREM', KEYS[1], KEYS[2])
end
return 0
`;
const QUOTA = `
if redis.call('SISMEMBER', KEYS[1], ARGV[1]) == 1 then return 1 end
if redis.call('SCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('SADD', KEYS[1], ARGV[1])
redis.call('PEXPIREAT', KEYS[1], ARGV[3])
return 1
`;

function minimumAt(now: number, minutes: number) {
  return Math.floor((now - minutes * MINUTE) / MINUTE) * MINUTE;
}

@Injectable()
export class DeviceTelemetryStore implements OnModuleInit, OnModuleDestroy {
  readonly policy = deviceRetentionPolicy(process.env);
  private readonly redis: Redis;
  private readonly logger = new Logger(DeviceTelemetryStore.name);
  private worker?: ReturnType<typeof setInterval>;
  private cleaner?: ReturnType<typeof setInterval>;
  private flushing = false;
  private cleaning = false;
  private lostBuckets = 0;
  private readonly pending = PREFIX + 'pending';

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService
  ) {
    const url = config.get<string>('DEVICE_MONITOR_REDIS_URL');
    const options = {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 3000
    };
    this.redis = url
      ? new Redis(url, options)
      : new Redis({
          ...options,
          host: config.get<string>('redis.host', '127.0.0.1'),
          port: config.get<number>('redis.port', 6379)
        });
    this.redis.on('error', (error) =>
      this.logger.warn(`Device telemetry Redis: ${error.message}`)
    );
  }

  onModuleInit() {
    void this.redis.connect().catch((error: unknown) => {
      this.logger.warn(
        `Device telemetry Redis is unavailable: ${error instanceof Error ? error.message : 'connection failed'}`
      );
    });
    this.worker = setInterval(
      () => void this.maintain('rollup', () => this.flush()),
      2000
    );
    this.cleaner = setInterval(
      () => void this.maintain('cleanup', () => this.cleanup()),
      30_000
    );
    this.worker.unref();
    this.cleaner.unref();
  }

  onModuleDestroy() {
    clearInterval(this.worker);
    clearInterval(this.cleaner);
    this.redis.disconnect();
  }

  private async maintain(name: string, action: () => Promise<unknown>) {
    try {
      await action();
    } catch (error) {
      this.logger.warn(
        `Device telemetry ${name}: ${error instanceof Error ? error.message : 'failed'}`
      );
    }
  }

  private hotKey(id: string, device: string, at: number) {
    return `${PREFIX}hot:${id}:${device}:${at}`;
  }

  async ingestNormal(
    id: string,
    device: string,
    credential: string,
    version: string,
    now: Date,
    samples: DeviceSample[]
  ) {
    const hotMs = this.policy.hotMinutes * MINUTE;
    const points = samples
      .filter(({ at }) => +at >= +now - hotMs && +at <= +now + MINUTE)
      .map((point) => {
        const tick = +point.at;
        const minute = Math.floor(tick / MINUTE) * MINUTE;
        return {
          tick: String(tick),
          hot: this.hotKey(id, device, minute),
          hotExpiry: minute + hotMs + 2 * MINUTE,
          raw: JSON.stringify(point),
          stats: sampleStats(point.payload),
          buckets: BUCKET_SECONDS.map((seconds) => {
            const size = seconds * 1000;
            const time = Math.floor(tick / size) * size;
            return {
              key: `${PREFIX}bucket:${id}:${device}:${seconds}:${time}`,
              due: Math.max(time + size + 15_000, +now),
              expires: time + size + hotMs + HOUR
            };
          })
        };
      });
    await this.redis.eval(
      HOT_SCRIPT,
      2,
      this.pending,
      PREFIX + 'presence:' + credential,
      JSON.stringify(points),
      JSON.stringify({ seen: +now, version }),
      this.policy.summaryDays * DAY
    );
  }

  async presences(credentials: string[]) {
    const entries = new Map<string, Presence>();
    for (let i = 0; i < credentials.length; i += 400) {
      const keys = credentials.slice(i, i + 400);
      const values = await this.redis.mget(
        keys.map((value) => PREFIX + 'presence:' + value)
      );
      values.forEach((value, index) => {
        if (value) entries.set(keys[index], JSON.parse(value) as Presence);
      });
    }
    return entries;
  }

  async hot(id: string, device: string, now: Date) {
    const keys = [];
    const end = Math.floor((+now + MINUTE) / MINUTE) * MINUTE;
    for (
      let at = minimumAt(+now, this.policy.hotMinutes);
      at <= end;
      at += MINUTE
    )
      keys.push(this.hotKey(id, device, at));
    const pipeline = this.redis.pipeline();
    for (const key of keys) pipeline.hvals(key);
    const results = await pipeline.exec();
    const points = (results ?? []).flatMap(([error, items]) => {
      if (error) throw error;
      return (items as string[]).map((item) => {
        const record = JSON.parse(item) as DeviceSample;
        return { ...record, at: new Date(record.at) };
      });
    });
    return points
      .filter(({ at }) => +at >= +now - this.policy.hotMinutes * MINUTE)
      .sort((a, b) => +b.at - +a.at);
  }

  async allowRequest(credential: string) {
    return (
      (await this.redis.set(
        PREFIX + 'rate:' + credential,
        '1',
        'PX',
        1500,
        'NX'
      )) === 'OK'
    );
  }

  async allowAnomaly(id: string, capture: string, at: Date) {
    const day = Math.floor(+at / DAY) * DAY;
    return (
      (await this.redis.eval(
        QUOTA,
        1,
        `${PREFIX}quota:${id}:${day}`,
        capture,
        this.policy.dailyAnomalyLimit,
        day + (this.policy.captureDays + 1) * DAY
      )) === 1
    );
  }

  async flush(now = new Date()) {
    if (this.flushing) return 0;
    this.flushing = true;
    let flushed = 0;
    try {
      for (let batch = 0; batch < 4; batch++) {
        const keys = await this.redis.zrangebyscore(
          this.pending,
          '-inf',
          +now,
          'LIMIT',
          0,
          250
        );
        if (!keys.length) break;
        const values = await this.redis.mget(keys);
        const records = keys.flatMap((key, index) => {
          const value = values[index];
          if (!value) return [];
          const [terminal, device, seconds, time] = key
            .slice((PREFIX + 'bucket:').length)
            .split(':');
          return [
            {
              terminal,
              device,
              seconds: Number(seconds),
              time: new Date(Number(time)),
              stats: JSON.parse(value) as DeviceRollup
            }
          ];
        });
        if (records.length) {
          await this.prisma.$executeRaw(Prisma.sql`
            INSERT INTO v2_device_telemetry_buckets (terminal_id, device_id, seconds, at, samples, stats)
            VALUES ${Prisma.join(
              records.map(
                (row) =>
                  Prisma.sql`(${row.terminal}, ${row.device}, ${row.seconds}, ${row.time}, ${row.stats.n}, ${JSON.stringify(row.stats)})`
              )
            )}
            AS incoming
            ON DUPLICATE KEY UPDATE
              stats = IF(incoming.samples >= v2_device_telemetry_buckets.samples, incoming.stats, v2_device_telemetry_buckets.stats),
              samples = GREATEST(incoming.samples, v2_device_telemetry_buckets.samples)
          `);
        }
        const ack = this.redis.pipeline();
        keys.forEach((key, index) =>
          ack.eval(ACK, 2, this.pending, key, values[index] ?? '')
        );
        const results = await ack.exec();
        for (const [error] of results ?? []) if (error) throw error;
        if (records.length !== keys.length) {
          this.lostBuckets += keys.length - records.length;
          this.logger.warn(
            `Expired device buckets before persistence: ${keys.length - records.length}`
          );
        }
        flushed += records.length;
      }
      return flushed;
    } finally {
      this.flushing = false;
    }
  }

  async cleanup(now = new Date()) {
    if (this.cleaning) return 0;
    this.cleaning = true;
    try {
      let removed = 0;
      const from = (delay: number) => new Date(+now - delay);
      const limit = this.policy.cleanupBatch;
      const limits = [
        [60, this.policy.minuteHours * HOUR],
        [300, this.policy.fiveMinuteDays * DAY],
        [3600, this.policy.hourlyDays * DAY]
      ];
      for (let round = 0; round < 4; round++) {
        let expired = 0;
        for (const [seconds, span] of limits) {
          expired += await this.prisma
            .$executeRaw`DELETE FROM v2_device_telemetry_buckets
            WHERE seconds = ${seconds} AND at < ${from(span)} ORDER BY at LIMIT ${limit}`;
        }
        expired += await this.prisma.$executeRaw`DELETE FROM v2_device_telemetry
          WHERE kind = 'normal' AND at < ${from(3 * DAY)} ORDER BY at LIMIT ${limit}`;
        for (const kind of ['diagnostic', 'anomaly']) {
          expired += await this.prisma
            .$executeRaw`DELETE FROM v2_device_telemetry
            WHERE kind = ${kind} AND at < ${from(this.policy.captureDays * DAY)} ORDER BY at LIMIT ${limit}`;
        }
        expired += await this.prisma
          .$executeRaw`DELETE FROM v2_device_capture_summaries
          WHERE last_at < ${from(this.policy.summaryDays * DAY)} ORDER BY last_at LIMIT ${limit}`;
        expired += await this.prisma
          .$executeRaw`DELETE FROM v2_device_diagnostics
          WHERE expires_at < ${from(this.policy.summaryDays * DAY)} ORDER BY expires_at LIMIT ${limit}`;
        removed += expired;
        if (expired < limit) break;
      }
      return removed;
    } finally {
      this.cleaning = false;
    }
  }

  async queueState() {
    const oldest = await this.redis.zrange(this.pending, 0, 0, 'WITHSCORES');
    const due = await this.redis.zcount(this.pending, '-inf', Date.now());
    return {
      pending: await this.redis.zcard(this.pending),
      due,
      oldestDueAt: oldest[1] ? +oldest[1] : null,
      expiredBeforeWrite: this.lostBuckets
    };
  }

  async history(
    id: string,
    device: string,
    range: Exclude<DeviceHistoryRange, 'live'>,
    now: Date
  ) {
    const choices = {
      day: {
        seconds: 60,
        span: Math.min(24, this.policy.minuteHours) * HOUR,
        group: 60
      },
      week: {
        seconds: 300,
        span: Math.min(7, this.policy.fiveMinuteDays) * DAY,
        group: 300
      },
      month: {
        seconds: 3600,
        span: Math.min(30, this.policy.hourlyDays) * DAY,
        group: 3600
      },
      long: { seconds: 3600, span: this.policy.hourlyDays * DAY, group: 21_600 }
    } as const;
    const choice = choices[range];
    const from = new Date(+now - choice.span);
    const rows = await this.prisma.v2DeviceTelemetryBucket.findMany({
      where: {
        terminalId: id,
        deviceId: device,
        seconds: choice.seconds,
        at: { gte: from, lte: now }
      },
      orderBy: { at: 'asc' },
      take: Math.ceil(choice.span / (choice.seconds * 1000)) + 1,
      select: { at: true, stats: true }
    });
    const legacyEnd = rows[0]?.at ?? now;
    const legacyFrom = new Date(Math.max(+from, +now - 3 * DAY));
    const legacy =
      legacyFrom < legacyEnd
        ? await this.prisma.v2DeviceTelemetry.findMany({
            where: {
              terminalId: id,
              kind: 'normal',
              at: { gte: legacyFrom, lt: legacyEnd },
              payload: { path: '$.device', equals: device }
            },
            orderBy: { at: 'asc' },
            take: 26_000,
            select: { at: true, payload: true }
          })
        : [];
    const grouped = new Map<number, DeviceRollup>();
    for (const row of [
      ...legacy.map(({ at, payload }) => ({
        at,
        stats: sampleStats(payload as Prisma.InputJsonObject)
      })),
      ...rows
    ]) {
      const time =
        Math.floor(+row.at / (choice.group * 1000)) * choice.group * 1000;
      const target = grouped.get(time) ?? { n: 0, m: {} };
      combineRollup(target, row.stats as unknown as DeviceRollup);
      grouped.set(time, target);
    }
    return {
      from,
      to: now,
      seconds: choice.group,
      points: Array.from(grouped, ([at, stats]) =>
        historyPoint(new Date(at), choice.group, stats)
      )
    };
  }
}
