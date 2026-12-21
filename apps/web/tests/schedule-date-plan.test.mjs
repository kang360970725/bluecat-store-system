import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dateChanges,
  paintDates,
  eligibleOn
} from '../src/views/v2/schedule-date-plan.ts';

const dates = [1, 2, 3, 4].map((n) => '2027-01-0' + n);
const day = { positionId: 'desk', shiftValue: 'early' };
const night = { positionId: 'floor', shiftValue: 'late' };
const rest = { ...night, shiftValue: 'REST' };

test('切换班次和岗位只影响新点的日期，白班、晚班、休息一起保存', () => {
  const brush = { ...day };
  const first = paintDates({}, dates.slice(0, 2), brush);
  Object.assign(brush, night);
  const second = paintDates(first, [dates[2]], brush);
  const all = paintDates(second, [dates[3]], rest);
  assert.deepEqual(Object.values(first), [day, day]);
  assert.deepEqual(Object.values(all), [day, day, night, rest]);
  const changes = dateChanges(
    dates.map((date) => ({ date })),
    all
  );
  assert.deepEqual(
    changes.map((x) => [x.positionId, x.shiftId, x.isRest]),
    [
      ['desk', 'early', false],
      ['desk', 'early', false],
      ['floor', 'late', false],
      ['floor', undefined, true]
    ]
  );
});

test('一键补齐保留已点选日期，改班、再点撤回及前一版本独立', () => {
  const before = paintDates({}, [dates[0]], rest);
  const filled = paintDates(before, dates, day, true);
  assert.deepEqual(Object.values(filled), [rest, day, day, day]);
  const changed = paintDates(filled, [dates[1]], night);
  assert.deepEqual(changed[dates[1]], night);
  assert.deepEqual(filled[dates[1]], day);
  assert.equal(paintDates(changed, [dates[1]], night)[dates[1]], undefined);
});

test('相同安排跳过，只对实际变更的日期提交原记录版本', () => {
  const assignment = {
    id: 'slot',
    updatedAt: '2026-12-18T09:30:00.000Z',
    position: { id: 'desk' },
    shift: { id: 'early' },
    isRest: false
  };
  const rows = [{ date: dates[0], assignment }];
  assert.deepEqual(dateChanges(rows, paintDates({}, dates, day)), []);
  assert.deepEqual(dateChanges(rows, paintDates({}, dates, night)), [
    {
      date: dates[0],
      assignmentId: assignment.id,
      updatedAt: assignment.updatedAt,
      positionId: 'floor',
      shiftId: 'late',
      isRest: false
    }
  ]);
});

test('允许在本店有效历史任职内补排，不跨越任职空档或借用他人记录', () => {
  const job = { employee: { id: 'a' }, startedOn: '2026-12-19T00:00:00Z' };
  const history = [
    { employeeId: 'a', startedOn: '2026-12-02', endedOn: '2026-12-15' },
    { employeeId: 'b', startedOn: '2026-12-01', endedOn: '2026-12-31' }
  ];
  assert.deepEqual(
    ['01', '02', '15', '16', '18', '19', '31'].map((d) =>
      eligibleOn(job, '2026-12-' + d, history)
    ),
    [false, true, true, false, false, true, true]
  );
});

test('合并保存循环时，手点的同班次也保留为例外，循环之前的相同安排不重写', () => {
  const days = dates.map((date) => ({
    date,
    assignment: {
      id: date,
      updatedAt: 'v1',
      position: { id: day.positionId },
      shift: { id: day.shiftValue },
      isRest: false
    }
  }));
  const plan = paintDates({}, dates, day);
  assert.deepEqual(dateChanges(days, plan), []);
  assert.deepEqual(
    dateChanges(days, plan, dates[2]).map((d) => d.date),
    dates.slice(2)
  );
});
