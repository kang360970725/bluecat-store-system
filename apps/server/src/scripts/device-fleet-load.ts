import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { CurrentUser } from '@bluecat/shared';
import { DatabaseModule } from '../database/database.module';
import { PrismaService } from '../database/prisma.service';
import { responseInterceptor } from '../common/response.interceptor';
import { V2DeviceMonitorModule } from '../modules/v2-device-monitor/v2-device-monitor.module';
import { DeviceTelemetryStore } from '../modules/v2-device-monitor/device-telemetry-store';
import {
  HOUR,
  DAY
} from '../modules/v2-device-monitor/device-retention-policy';

const jwtSecret = randomBytes(32).toString('hex');
const admin = {
  id: 'fleet-load-fixture',
  roles: ['super_admin']
} as CurrentUser;
@Injectable()
class LoadStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: jwtSecret
    });
  }
  validate(account: CurrentUser) {
    return account;
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
    DatabaseModule,
    V2DeviceMonitorModule
  ],
  providers: [LoadStrategy]
})
class FleetLoadModule {}

const FLEET = 2000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const hexID = (value: number) => value.toString(16).padStart(32, '0');
const percentile = (samples: number[], rate: number) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return Math.round(sorted[Math.floor((sorted.length - 1) * rate)] ?? 0);
};

async function main() {
  assert.match(
    process.env.DATABASE_URL ?? '',
    /^mysql:\/\/root@127\.0\.0\.1:34342\/bluecat_device_load\?connection_limit=5$/
  );
  assert.equal(process.env.DEVICE_MONITOR_REDIS_URL, 'redis://127.0.0.1:34343');
  const app = await NestFactory.create(FleetLoadModule, {
    logger: ['error', 'warn']
  });
  app.useGlobalInterceptors(responseInterceptor);
  try {
    await app.listen(0, '127.0.0.1');
    const base = (await app.getUrl()) + '/v2/device-monitor';
    const db = app.get(PrismaService);
    const store = app.get(DeviceTelemetryStore);
    const session = new JwtService({ secret: jwtSecret }).sign(admin);
    assert.equal(
      await db.v2DeviceTerminal.count(),
      0,
      'requires a fresh isolated database'
    );
    const org = await db.v2Organization.create({
      data: { name: 'Fleet load', code: 'LOAD_ONLY', type: 'HEADQUARTERS' }
    });
    await db.v2Store.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({
        id: 'fixture-store-' + i,
        organizationId: org.id,
        name: 'Load ' + i,
        code: 'LOAD-' + i,
        status: 'OPERATING'
      }))
    });
    const devices = Array.from({ length: FLEET }, (_, index) => ({
      id: 'fixture-seat-' + index,
      storeId: 'fixture-store-' + (index % 20),
      seat: String(index),
      deviceId: hexID(index),
      token: randomBytes(32).toString('hex')
    }));
    for (let at = 0; at < devices.length; at += 250) {
      await db.v2DeviceTerminal.createMany({
        data: devices.slice(at, at + 250).map(({ token, ...device }) => ({
          ...device,
          credentialHash: createHash('sha256').update(token).digest('hex')
        }))
      });
    }
    const witness = new Date();
    const expiredAt = new Date(+witness - (store.policy.hourlyDays + 2) * DAY);
    const seedStats = { n: 6, m: { cpuPercent: [120, 6, 10, 40] } };
    for (const seconds of [60, 300, 3600]) {
      for (let day = 0; day < 8; day++) {
        for (let at = 0; at < devices.length; at += 250) {
          await db.v2DeviceTelemetryBucket.createMany({
            data: devices.slice(at, at + 250).map(({ id, deviceId }) => ({
              terminalId: id,
              deviceId,
              seconds,
              at: new Date(+expiredAt - day * DAY),
              samples: 6,
              stats: seedStats
            }))
          });
        }
      }
    }
    await db.v2DeviceTelemetry.createMany({
      data: devices.slice(0, 500).map(({ id }) => ({
        terminalId: id,
        kind: 'anomaly',
        captureId: 'expired-capture',
        trigger: 'link_lost',
        at: expiredAt,
        payload: { cpuPercent: 20 }
      }))
    });
    const oldCaptureAt = new Date(
      +witness - (store.policy.captureDays + 1) * DAY
    );
    await db.v2DeviceCaptureSummary.create({
      data: {
        terminalId: devices[0].id,
        captureId: 'summary-only',
        kind: 'anomaly',
        trigger: 'link_lost',
        firstAt: oldCaptureAt,
        lastAt: oldCaptureAt
      }
    });

    const pointsPayload = {
      cpuPercent: 37,
      memoryPercent: 55,
      gpuUsagePercent: 61,
      gpuTemperatureC: 64,
      vramUsedPercent: 43,
      gpuPowerWatts: 92,
      peaks: { cpuPercent: 71, gpuTemperatureC: 76 },
      metricCounts: { cpuPercent: 10 },
      minima: { cpuPercent: 18 },
      intervalSeconds: 10,
      uptimeSeconds: 665,
      games: ['fixture'],
      network: {
        gateway: '192.0.2.1',
        gatewayRttMs: 1,
        gatewayProbeCount: 12,
        gatewayProbeLossPercent: 0,
        gatewaySentDelta: 3,
        gatewayFailedDelta: 0,
        publicProbeStatus: 'ok',
        publicTcpConnectMs: 40,
        receiveLinkBps: 1e9,
        uploadBps: 200_000,
        downloadBps: 1_500_000
      }
    };
    async function report(index: number, timestamps: number[]) {
      const device = devices[index];
      const response = await fetch(base + '/ingest', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + device.token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          schema: 1,
          device: device.deviceId,
          version: '0.3.0-fleet-test',
          points: timestamps.map((time) => ({
            at: new Date(time).toISOString(),
            kind: 'normal',
            captureId: '',
            payload: pointsPayload
          }))
        }),
        signal: AbortSignal.timeout(10_000)
      });
      await response.arrayBuffer();
      assert.equal(response.status, 200);
    }
    async function query(route: string) {
      const response = await fetch(base + route, {
        headers: { Authorization: 'Bearer ' + session },
        signal: AbortSignal.timeout(10_000)
      });
      const data = await response.json();
      assert.equal(response.status, 200);
      return data.data;
    }

    if (process.env.DEVICE_FLEET_WARM === '1') {
      const seedTime = new Date();
      const samplesPerDevice = Math.floor(
        (store.policy.hotMinutes * 60 - 30) / 10
      );
      for (let index = 0; index < devices.length; index += 20) {
        await Promise.all(
          devices.slice(index, index + 20).map((device, offset) =>
            store.ingestNormal(
              device.id,
              device.deviceId,
              createHash('sha256').update(device.token).digest('hex'),
              '0.3.0-fleet-test',
              seedTime,
              Array.from({ length: samplesPerDevice }, (_, step) => ({
                at: new Date(
                  +seedTime - (step + 1) * 10000 - ((index + offset) % 100) * 50
                ),
                kind: 'normal',
                captureId: '',
                payload: { ...pointsPayload, device: device.deviceId }
              }))
            )
          )
        );
      }
      const deadline = Date.now() + 300_000;
      while ((await store.queueState()).due > 0 && Date.now() < deadline) {
        await store.flush();
        await pause(250);
      }
      assert.equal(
        (await store.queueState()).due,
        0,
        'warm data failed to settle'
      );
      const activeHot = await store.hot(
        devices[0].id,
        devices[0].deviceId,
        new Date()
      );
      assert.ok(
        activeHot.length >= samplesPerDevice / 2,
        'insufficient warm cache'
      );
      console.log(
        JSON.stringify({
          cacheSeedPoints: samplesPerDevice * FLEET,
          witnessHotPoints: activeHot.length
        })
      );
    }
    const summaryResult = await query(
      '/terminals/fixture-seat-0/points?capture=summary-only'
    );
    assert.equal(summaryResult.captureSummary.rawAvailable, false);
    assert.equal(summaryResult.points.length, 0);
    let maxDueLagMs = 0;
    let maxPending = 0;
    let maxExpired = 48_000;
    let running = true;
    const telemetryMonitor = (async () => {
      while (running) {
        const state = await store.queueState();
        maxPending = Math.max(maxPending, state.pending);
        if (state.oldestDueAt)
          maxDueLagMs = Math.max(maxDueLagMs, Date.now() - state.oldestDueAt);
        await pause(500);
      }
    })();
    const snapshots: unknown[] = [];
    try {
      const scenarios =
        process.env.DEVICE_FLEET_CADENCE === '0.4'
          ? [
              {
                name: 'batch-180s-heartbeat-30s',
                interval: 30000,
                upload: 180000,
                seconds: 210
              }
            ]
          : [
              { name: 'legacy-5s', interval: 5000, upload: 10000, seconds: 70 },
              {
                name: 'batch-30s-heartbeat-15s',
                interval: 15000,
                upload: 30000,
                seconds: 130
              }
            ];
      for (const scenario of scenarios) {
        const duration = scenario.seconds * 1000;
        const start = Date.now();
        const groups = scenario.interval / 50;
        const latencies: number[] = [];
        const queries: number[] = [];
        let failed = 0;
        let queryFailures = 0;
        const inFlight = new Set<Promise<void>>();
        let peakInFlight = 0;
        const reader = (async () => {
          let next = 0;
          while (Date.now() < start + duration) {
            const at = performance.now();
            const requested =
              next++ % 5 === 0
                ? '/stores'
                : '/terminals/fixture-seat-' +
                  ((next * 179) % FLEET) +
                  '/points?range=day';
            try {
              await query(requested);
              queries.push(performance.now() - at);
            } catch {
              ++queryFailures;
            }
            await pause(800);
          }
        })();
        for (let slot = 0; slot * 50 < duration; slot++) {
          const target = start + slot * 50;
          if (Date.now() < target) await pause(target - Date.now());
          const group = slot % groups;
          const cycle = Math.floor(slot / groups);
          for (let index = group; index < FLEET; index += groups) {
            const cycles = scenario.upload / scenario.interval;
            const phase = Math.floor(index / groups) + group;
            const full = (cycle + phase) % cycles === 0;
            const timestamps = full
              ? Array.from(
                  { length: Math.max(1, scenario.upload / 10_000) },
                  (_, i) =>
                    target -
                    (Math.max(1, scenario.upload / 10_000) - 1 - i) * 10_000
                )
              : [];
            const at = performance.now();
            const request = report(index, timestamps)
              .then(() => {
                latencies.push(performance.now() - at);
              })
              .catch(() => {
                failed++;
              })
              .finally(() => {
                inFlight.delete(request);
              });
            inFlight.add(request);
            peakInFlight = Math.max(peakInFlight, inFlight.size);
          }
        }
        await Promise.all(inFlight);
        await reader;
        const result = {
          scenario: scenario.name,
          seconds: scenario.seconds,
          successful: latencies.length,
          failed,
          requestsPerSecond: Math.round(latencies.length / scenario.seconds),
          p95Ms: percentile(latencies, 0.95),
          p99Ms: percentile(latencies, 0.99),
          queryCount: queries.length,
          queryFailures,
          queryP95Ms: percentile(queries, 0.95),
          peakInFlight
        };
        snapshots.push(result);
        console.log(JSON.stringify(result));
        assert.equal(failed, 0);
        assert.equal(queryFailures, 0);
        assert.ok(result.p95Ms <= 500, 'ingest latency p95 above 500ms');
        assert.ok(result.queryP95Ms <= 1500, 'query latency p95 above 1500ms');
        maxExpired = await db.v2DeviceTelemetryBucket.count({
          where: { at: { lte: expiredAt } }
        });
      }
    } finally {
      running = false;
      await telemetryMonitor;
    }

    const retention = await query('/retention-status');
    assert.equal(retention.policy.hotMinutes, store.policy.hotMinutes);
    assert.equal(retention.queue.expiredBeforeWrite, 0);
    const authorities = await query('/stores');
    assert.equal(
      authorities.flatMap(
        (item: { deviceTerminals: unknown[] }) => item.deviceTerminals
      ).length,
      FLEET
    );
    const deviceCounts = await db.v2DeviceTelemetryBucket.groupBy({
      by: ['terminalId'],
      where: { seconds: 60, at: { gte: new Date(+witness - HOUR) } }
    });
    assert.equal(deviceCounts.length, FLEET);
    assert.equal(maxExpired, 0);
    assert.equal(
      await db.v2DeviceTelemetry.count({ where: { kind: 'normal' } }),
      0
    );
    assert.equal(
      await db.v2DeviceTelemetry.count({ where: { at: expiredAt } }),
      0
    );
    const after = await store.queueState();
    assert.equal(after.expiredBeforeWrite, 0);
    assert.ok(maxDueLagMs <= 15_000, 'rollup due lag above 15 seconds');
    const queried = await query('/terminals/fixture-seat-0/points?range=day');
    assert.ok(queried.points.length > 0);
    assert.equal(queried.points[0].payload.peaks.cpuPercent, 71);
    assert.equal(queried.points[0].payload.network.gatewayProbeLossPercent, 0);
    // Exercise future due times for the coarse tiers without hours of idle waiting.
    for (let batch = 0; batch < 24; batch++) {
      const count = await store.flush(new Date(Date.now() + 2 * HOUR));
      if (!count) break;
    }
    const levels = await db.v2DeviceTelemetryBucket.groupBy({
      by: ['seconds'],
      where: { at: { gte: new Date(+witness - 2 * HOUR) } },
      _count: true
    });
    assert.equal(levels.length, 3);
    for (const range of ['week', 'month', 'long'])
      assert.ok(
        (await query('/terminals/fixture-seat-0/points?range=' + range)).points
          .length
      );
    console.log(
      JSON.stringify({
        fleet: FLEET,
        seededExpiredRows: 48_500,
        expiredRowsRemaining: maxExpired,
        maxPending,
        maxDueLagMs,
        expiredBeforeWrite: after.expiredBeforeWrite,
        coveredDevices: deviceCounts.length,
        levels,
        snapshots
      })
    );
  } finally {
    await app.close();
  }
}
void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
