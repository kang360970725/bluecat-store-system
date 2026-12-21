import assert from 'node:assert/strict';
import type { Prisma } from '@prisma/client';
import {
  cycleIndex,
  personalRules,
  populatePersonalSchedules,
  savePersonalSchedule
} from './personal-schedule';

async function run() {
  const anchorOn = new Date('2026-12-01');
  const period = {
    id: 'jan',
    storeId: 'shop',
    startsOn: new Date('2027-01-01'),
    endsOn: new Date('2027-01-04')
  };
  const work = (positionId: string) => ({ positionId, shiftId: 'day' });
  const rest = { positionId: 'cs', shiftId: null };
  const cycle = [work('cs'), work('floor'), work('desk'), rest];
  const rule = {
    id: 2,
    employmentId: 'job',
    anchorOn,
    effectiveOn: anchorOn,
    employment: { employeeId: 'a', startedOn: anchorOn },
    cycle
  };
  const other = {
    ...rule,
    id: 3,
    employmentId: 'other',
    employment: { employeeId: 'b', startedOn: new Date('2027-01-02') },
    cycle: [
      work('floor'),
      work('floor'),
      work('floor'),
      work('floor'),
      rest,
      rest
    ]
  };
  const positions = ['cs', 'floor', 'desk'];
  const rows: Prisma.V2ScheduleAssignmentCreateManyInput[] = [];
  const db = {
    v2Employment: {
      findFirst: async () => ({ ...rule.employment, id: 'job' })
    },
    v2PersonalScheduleRule: {
      findMany: async () => [
        rule,
        other,
        { ...rule, id: 1, cycle: [work('cs')] }
      ]
    },
    v2StorePosition: { findMany: async () => positions.map((id) => ({ id })) },
    v2StoreShift: {
      findMany: async () => [
        { id: 'day', startsAt: '09:00', endsAt: '21:00', spansNextDay: false },
        { id: 'night', startsAt: '21:00', endsAt: '10:00', spansNextDay: true }
      ]
    },
    v2ScheduleAssignment: {
      createMany: async ({ data }: { data: typeof rows }) => rows.push(...data)
    }
  } as unknown as Prisma.TransactionClient;
  await populatePersonalSchedules(db, period, 'manager');
  assert.deepEqual(
    rows
      .filter((r) => r.employeeId === 'a')
      .map((r) => (r.isRest ? 'rest' : r.positionId)),
    ['rest', 'cs', 'floor', 'desk']
  );
  assert.deepEqual(
    rows.filter((r) => r.employeeId === 'b').map((r) => r.isRest),
    [false, false, true]
  );
  assert.equal(cycleIndex(new Date('2027-02-01'), anchorOn, 4), 2);
  assert.equal(
    cycleIndex(new Date('2028-03-01'), new Date('2028-02-01'), 6),
    5
  );
  const dto = { employmentId: 'job', cycle, phase: 0, expectedRuleId: 2 };
  await assert.rejects(
    savePersonalSchedule(db, period, { ...dto, expectedRuleId: 1 }, 'manager'),
    /规则已变更/
  );
  await assert.rejects(
    savePersonalSchedule(db, period, { ...dto, phase: 4 }, 'manager'),
    /起始轮次/
  );
  await assert.rejects(
    savePersonalSchedule(
      db,
      period,
      {
        ...dto,
        cycle: [work('cs'), { positionId: 'floor', shiftId: 'night' }]
      },
      'manager'
    ),
    /跨夜班/
  );
  // A one-day exception consumes its place in the cycle even when preserved.
  const later = new Date('2027-02-01');
  const existing = {
    periodId: period.id,
    overtime: false,
    lockedAt: null,
    _count: { attendanceCorrections: 0, attendancePunches: 0 }
  };
  const editDb = {
    ...db,
    v2PersonalScheduleRule: {
      ...db.v2PersonalScheduleRule,
      create: async ({ data }: { data: typeof rule }) => ({ ...data, id: 4 }),
      findFirst: async () => ({ effectiveOn: later })
    },
    v2SchedulePeriod: {
      findMany: async ({
        where
      }: {
        where: Prisma.V2SchedulePeriodWhereInput;
      }) => {
        assert.deepEqual(where, {
          storeId: 'shop',
          status: 'DRAFT',
          startsOn: { gte: period.startsOn, lt: later }
        });
        return [period];
      }
    },
    v2ScheduleAssignment: {
      ...db.v2ScheduleAssignment,
      findMany: async ({
        where
      }: {
        where: Prisma.V2ScheduleAssignmentWhereInput;
      }) => {
        assert.equal(where.employeeId, 'a');
        return [
          {
            ...existing,
            id: 'automatic',
            workDate: period.startsOn,
            personalRuleId: 2
          },
          {
            ...existing,
            id: 'manual',
            workDate: new Date('2027-01-02'),
            personalRuleId: null
          }
        ];
      },
      deleteMany: async ({
        where
      }: {
        where: Prisma.V2ScheduleAssignmentWhereInput;
      }) => {
        assert.deepEqual(where.id, { in: ['automatic'] });
      }
    }
  } as unknown as Prisma.TransactionClient;
  rows.length = 0;
  const saved = await savePersonalSchedule(editDb, period, dto, 'manager');
  assert.equal(saved.preserved, 1);
  assert.deepEqual(
    rows.map((r) => [
      new Date(r.workDate).getUTCDate(),
      r.isRest ? 'rest' : r.positionId
    ]),
    [
      [1, 'cs'],
      [3, 'desk'],
      [4, 'rest']
    ]
  );
  assert.ok(rows.every((r) => r.employeeId === 'a' && r.personalRuleId === 4));

  await assert.rejects(
    savePersonalSchedule(
      editDb,
      period,
      { ...dto, cycleStartsOn: '2027-01-05' },
      'manager'
    ),
    /开始日期/
  );
  rows.length = 0;
  const partial = await savePersonalSchedule(
    editDb,
    period,
    {
      ...dto,
      cycleStartsOn: '2027-01-02',
      replaceManual: true,
      overrides: [{ date: '2027-01-02', positionId: 'cs', isRest: true }]
    },
    'manager'
  );
  // The first day's existing cycle stays intact. The override consumes day one.
  assert.equal(partial.preserved, 1);
  assert.deepEqual(
    rows.map((r) => [new Date(r.workDate).getUTCDate(), r.positionId]),
    [
      [3, 'floor'],
      [4, 'desk']
    ]
  );
  rows.length = 0;
  await savePersonalSchedule(
    editDb,
    period,
    { ...dto, cycleStartsOn: '2027-01-03' },
    'manager'
  );
  assert.deepEqual(
    rows.map((r) => r.positionId),
    ['cs', 'floor']
  );
  positions.pop();
  rows.length = 0;
  assert.match((await personalRules(db, period))[0].problem ?? '', /岗位/);
  await populatePersonalSchedules(db, period, 'manager');
  assert.deepEqual(
    rows.map((r) => r.employeeId),
    ['b', 'b', 'b']
  );
  console.log('Personal schedule regression passed');
}

void run();
