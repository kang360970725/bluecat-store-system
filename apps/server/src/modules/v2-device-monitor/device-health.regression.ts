import assert from 'node:assert/strict';
import { assessDeviceHealth } from './device-health';

type Point = Parameters<typeof assessDeviceHealth>[0][number];
const now = new Date('2026-11-30T10:00:00Z');
const options = {
  now,
  scope: 'recent' as const,
  deviceId: 'current',
  lastSeenAt: now,
  enabled: true
};
function point(
  secondsAgo: number,
  payload: Partial<Point['payload']> = {},
  kind: Point['kind'] = 'normal'
): Point {
  return {
    at: new Date(+now - secondsAgo * 1000),
    kind,
    payload: {
      device: 'current',
      cpuPercent: 30,
      memoryPercent: 50,
      ...payload
    }
  };
}
const healthy = [point(1, { gpuUsagePercent: 100 }), point(11), point(21)];
assert.equal(assessDeviceHealth(healthy, options).status, 'normal');
assert.ok(assessDeviceHealth(healthy, options).missing.includes('显卡温度'));
for (const age of [121, 180, 190, 210]) {
  const batch = [age, age + 10, age + 20].map((second) => point(second));
  assert.equal(assessDeviceHealth(batch, options).status, 'normal');
}
const staleBatch = [211, 221, 231].map((second) => point(second));
const stale = assessDeviceHealth(staleBatch, options);
assert.equal(stale.status, 'insufficient');
assert.equal(stale.reason, 'stale_samples');
assert.equal(assessDeviceHealth([], options).reason, 'awaiting_samples');
const slowBatch = [239, 299, 359].map((second) =>
  point(second, { intervalSeconds: 60 })
);
assert.equal(assessDeviceHealth(slowBatch, options).status, 'normal');
assert.equal(
  assessDeviceHealth(
    [point(1, { cpuPercent: 100 }), point(11), point(21)],
    options
  ).status,
  'normal'
);
assert.equal(
  assessDeviceHealth([point(1), point(31), point(61)], options).status,
  'insufficient'
);
const hot = [1, 11, 21].map((second) =>
  point(second, { gpuTemperatureC: 87, cpuPercent: 96 })
);
assert.deepEqual(
  assessDeviceHealth(hot, options).findings.map(({ code }) => code),
  ['cpu_pressure', 'gpu_hot']
);
assert.equal(
  assessDeviceHealth(hot, { ...options, deviceId: 'replacement' }).status,
  'insufficient'
);
const offline = assessDeviceHealth(healthy, {
  ...options,
  lastSeenAt: new Date(+now - 90_000)
});
assert.equal(offline.status, 'offline');
assert.equal(offline.findings[0]?.title, '机位离线');
const net = (rate: number) => ({ network: { receiveLinkBps: rate } });
const link = [
  point(1, net(1e8)),
  point(11, net(1e8)),
  point(21, net(1e8)),
  point(31, net(1e9))
];
assert.equal(
  assessDeviceHealth(link, options).findings[0]?.code,
  'link_negotiation'
);
assert.equal(assessDeviceHealth(link.slice(0, 3), options).findings.length, 0);
assert.equal(
  assessDeviceHealth(
    [
      point(1, net(1e8)),
      point(11, net(1e9)),
      point(21, net(1e8)),
      point(31, net(1e8)),
      point(41, net(1e8))
    ],
    options
  ).findings.length,
  0
);
const probeFail = (count: number) => ({
  network: {
    gatewayProbeLossPercent: 100,
    gatewayProbeCount: count,
    publicProbeStatus: 'failed'
  }
});
assert.deepEqual(
  assessDeviceHealth(
    [1, 11, 21].map((second) => point(second, probeFail(8))),
    options
  ).findings.map(({ code }) => code),
  ['gateway_loss']
);
assert.deepEqual(
  assessDeviceHealth(
    [1, 11, 21].map((second) => point(second, probeFail(1))),
    options
  ).findings.map(({ code }) => code),
  ['public_probe_failed']
);
const incident = { ...point(3800, {}, 'anomaly'), trigger: 'gateway_loss' };
assert.equal(
  assessDeviceHealth([incident], { ...options, scope: 'capture' }).findings[0]
    ?.code,
  'gateway_loss'
);
console.log('Device health assessment regression checks passed');
