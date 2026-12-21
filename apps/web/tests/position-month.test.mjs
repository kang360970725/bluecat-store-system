import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPositionMonth,
  monthCoverage,
  shiftBucket
} from '../src/views/v2/position-month.ts';

const desk = { id: 'desk', name: '前台' };
const floor = { id: 'floor', name: '外场' };
const retired = { id: 'old', name: '原客服' };
const day = { name: '白班 2', code: 'SHIFT_1', startsAt: '12:00' };
const night = { name: '晚班', code: 'SHIFT_2', spansNextDay: true };
const dates = ['2028-02-28', '2028-02-29'];
function assign(name, date, position, shift, overtime = false) {
  return {
    employee: { id: name, name },
    workDate: date + 'T00:00:00.000Z',
    position,
    shift,
    isRest: !shift,
    overtime
  };
}

test('按保存的班次名称和编码归类，不按固定时间、跨日或旧编码推断', () => {
  assert.equal(shiftBucket(day), 'day');
  assert.equal(shiftBucket({ name: '早班', code: 'NIGHT' }), 'day');
  assert.equal(shiftBucket({ name: '夜班 A', code: 'DAY' }), 'night');
  assert.equal(shiftBucket({ name: '通宵', code: 'STORE_NIGHT_2' }), 'night');
  assert.equal(shiftBucket({ name: '常规', code: 'DAY' }), 'day');
  assert.equal(shiftBucket({ name: '中班', code: 'DAY' }), 'other');
  assert.equal(
    shiftBucket({ name: '周末', code: 'SATURDAY', spansNextDay: true }),
    'other'
  );
  assert.equal(shiftBucket({ name: '节假日班', code: 'HOLIDAY' }), 'other');
  assert.equal(shiftBucket(null), 'other');
});

test('按实际当班岗位汇总多人，跨夜不补次日，休息不占班，加班保留', () => {
  const month = buildPositionMonth(
    dates,
    [desk, floor],
    [
      assign('甲', dates[1], floor, day),
      assign('甲', dates[0], desk, night),
      assign('乙', dates[0], desk, night),
      assign('丙', dates[0], desk, null),
      assign('丙', dates[0], floor, day, true),
      assign('丁', dates[1], desk, { name: '中班', code: 'MID' })
    ]
  );
  const all = monthCoverage(month, '');
  assert.deepEqual(
    all.rows.map((r) => r.date),
    dates
  );
  assert.deepEqual(
    all.rows[0].cells[0].night.map((a) => a.employee.name),
    ['甲', '乙']
  );
  assert.equal(all.rows[0].cells[0].day.length, 0);
  assert.equal(all.rows[0].cells[1].day[0].overtime, true);
  assert.equal(all.rows[1].cells[0].other[0].employee.name, '丁');
  assert.equal(all.rows[1].cells[1].day[0].employee.name, '甲');
  assert.deepEqual([all.dayGaps, all.nightGaps], [2, 3]);
  assert.deepEqual(
    all.rows.map((r) => r.gaps),
    [2, 3]
  );
  const only = monthCoverage(month, 'desk');
  assert.deepEqual([only.dayGaps, only.nightGaps], [2, 1]);
});

test('停用岗位仅展示当月历史工作记录，空班只统计启用岗位', () => {
  const month = buildPositionMonth(
    dates,
    [floor],
    [
      assign('甲', dates[0], retired, night),
      assign('乙', dates[1], { id: 'off' }, null),
      assign('丙', '2028-03-01', { id: 'next' }, day),
      assign('丁', dates[0], floor, day),
      assign('戊', dates[0], floor, night)
    ]
  );
  const all = monthCoverage(month, '');
  assert.deepEqual(
    all.columns.map((p) => p.id),
    ['floor', 'old']
  );
  assert.deepEqual(
    all.rows.filter((r) => r.gaps).map((r) => r.date),
    [dates[1]]
  );
  assert.deepEqual([all.dayGaps, all.nightGaps], [1, 1]);
  const history = monthCoverage(month, 'old');
  assert.equal(history.rows[0].cells[0].night.length, 1);
  assert.equal(history.dayGaps + history.nightGaps, 0);
});

test('未录入排班时仍列出完整月份，按筛选的岗位数计算每日空班', () => {
  for (const [month, length] of [
    ['2027-02', 28],
    ['2028-02', 29],
    ['2027-04', 30],
    ['2027-01', 31]
  ]) {
    const days = Array.from(
      { length },
      (_, i) => month + '-' + String(i + 1).padStart(2, '0')
    );
    const grid = buildPositionMonth(days, [desk, floor], []);
    const all = monthCoverage(grid, '');
    assert.equal(all.rows.length, length);
    assert.equal(all.dayGaps, length * 2);
    assert.equal(monthCoverage(grid, 'floor').nightGaps, length);
    assert.ok(all.rows.every((r) => r.gaps === 4));
  }
});

test('每个岗位独立计算缺口，零需求不报缺，多排不抵扣其他岗位或班次', () => {
  const positions = [
    { ...desk, dayRequired: 3, nightRequired: 0 },
    { ...floor, dayRequired: 0, nightRequired: 2 }
  ];
  const grid = buildPositionMonth(dates, positions, [
    assign('甲', dates[0], desk, day),
    assign('甲', dates[0], desk, day, true),
    assign('乙', dates[0], desk, day),
    assign('丙', dates[0], desk, night),
    assign('丁', dates[0], floor, night, true),
    assign('戊', dates[0], floor, null),
    assign('己', dates[0], floor, { name: '中班', code: 'MID' }),
    ...['甲', '乙', '丙', '丁'].map((n) => assign(n, dates[1], desk, day)),
    ...['戊', '己'].map((n) => assign(n, dates[1], floor, night))
  ]);
  const result = monthCoverage(grid, '');
  assert.deepEqual(
    result.rows[0].cells.map((c) => c.gaps),
    [
      { day: 1, night: 0 },
      { day: 0, night: 1 }
    ]
  );
  assert.equal(result.rows[0].cells[0].night[0].employee.name, '丙');
  assert.deepEqual(
    result.rows.map((r) => r.gaps),
    [2, 0]
  );
  assert.deepEqual([result.dayGaps, result.nightGaps], [1, 1]);
  assert.equal(monthCoverage(grid, 'desk').nightGaps, 0);
  assert.equal(monthCoverage(grid, 'floor').dayGaps, 0);
});
