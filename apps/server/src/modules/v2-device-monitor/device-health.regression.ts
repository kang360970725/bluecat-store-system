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
assert.equal(
  assessDeviceHealth(healthy, {
    ...options,
    lastSeenAt: new Date(+now - 45_000)
  }).status,
  'offline'
);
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
