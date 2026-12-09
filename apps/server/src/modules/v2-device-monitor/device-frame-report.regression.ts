import assert from 'node:assert/strict';
import { frameReport, readFrameWindows } from './device-frame-report';

const startedAt = new Date('2026-11-30T10:00:00Z');
const expiresAt = new Date(+startedAt + 300_000);
const [window] = readFrameWindows([
  {
    diagnosticId: 'test-123',
    slot: 2,
    application: 'CS2',
    frames: 600,
    durationMs: 10_000,
    maxMs: 200,
    bins: { 16: 590, 200: 10 }
  }
]);
assert.equal(window.frames, 600);
assert.throws(() => readFrameWindows([{ ...window, slot: 30 }]));
assert.throws(() => readFrameWindows([{ ...window, bins: { 10: 601 } }]));
const session = { startedAt, expiresAt, stoppedAt: null };
const snapshots = [{ slot: window.slot, payload: window }];
const host = [
  {
    at: new Date(+startedAt + 20_000),
    payload: { cpuPercent: 86, gpuTemperatureC: 73 }
  },
  { at: new Date(+startedAt + 30_000), payload: { cpuPercent: 99 } }
];
const result = frameReport(
  session,
  snapshots,
  host,
  new Date(+expiresAt + 20_000)
);
assert.equal(result.state, 'complete');
assert.equal(result.expectedWindows, 30);
assert.equal(result.receivedWindows, 1);
assert.equal(result.games[0].avgFps, 60);
assert.equal(result.games[0].p95Ms, 16);
assert.equal(result.games[0].p99Ms, 200);
assert.equal(result.worst[0].cpuPercent, 86);
assert.equal(frameReport(session, [], [], expiresAt).state, 'finalizing');
assert.deepEqual(
  frameReport(session, [], [], new Date(+expiresAt + 20_000)).games,
  []
);
console.log('Device diagnostic frame report regression checks passed');
