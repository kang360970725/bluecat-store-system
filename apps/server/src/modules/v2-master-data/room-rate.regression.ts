import assert from 'node:assert/strict';
import { machineLayoutSnapshot } from './store-machine-layout.service';

const seat = { kind: 'HOURLY', name: '基础费率', memberType: '蓝猫', period: '每天', amount: 0 };
const room = { ...seat, amount: 30 };
const area = { name: '示例', machines: ['001'], rates: [seat] };
const projected = machineLayoutSnapshot({
  externalStoreId: 'TEST', capturedAt: '2026-12-19T09:00:00+08:00',
  rows: [
    { ...area, areaId: '1', isRoom: true, roomRates: [room] },
    { ...area, areaId: '2', isRoom: false, roomRates: [room] },
    { ...area, areaId: '3', isRoom: true, roomRates: [{ ...room, amount: -1 }] },
    { ...area, areaId: '4' }
  ]
}, 'TEST');
assert.deepEqual(projected?.areas.map(row => row.roomRates?.[0].amount ?? null), [30, null, null, null]);
assert.deepEqual(projected?.areas.map(row => row.rates?.[0].amount), [0, 0, 0, 0]);
