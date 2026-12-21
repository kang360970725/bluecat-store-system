import assert from 'node:assert/strict';
import type { CurrentUser } from '@bluecat/shared';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../database/prisma.service';
import { V2OperationsService } from './v2-operations.service';

async function run() {
  const user = {
    id: 'manager',
    accessibleStoreIds: ['shop'],
    roles: ['store_manager']
  } as CurrentUser;
  const input = {
    employeeId: 'employee',
    periodId: 'month',
    positionId: 'floor',
    shiftId: 'day',
    workDate: '2026-12-18'
  };
  const day = new Date(input.workDate);
  const period = {
    id: 'month',
    storeId: 'shop',
    startsOn: day,
    endsOn: day,
    status: 'DRAFT'
  };
  const assignment = {
    ...input,
    workDate: day,
    period,
    id: 'a',
    updatedAt: new Date('2026-12-17T12:00:00Z'),
    note: '原备注',
    lockedAt: null,
    overtime: false,
    _count: { attendanceCorrections: 0, attendancePunches: 0 }
  };
  const writes: Array<{
    positionId: string;
    shiftId: string | null;
    isRest: boolean;
  }> = [];
  let conflict = false;
  let hasRegular = false;
  const tx = {
    v2SchedulePeriod: { findUnique: async () => period },
    v2StoreShift: { findFirst: async () => ({ id: 'day' }) },
    v2Employment: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.storeId, period.storeId);
        assert.equal(where.positionId, undefined);
        assert.deepEqual(where.employee, { status: 'ACTIVE', deletedAt: null });
        const effectiveDay = (where.startedOn as { lte: Date }).lte;
        assert.ok(
          effectiveDay >= period.startsOn && effectiveDay <= period.endsOn
        );
        assert.deepEqual(where.OR, [
          { endedOn: null },
          { endedOn: { gte: effectiveDay } }
        ]);
        return where.employeeId === input.employeeId
          ? { id: 'cashier-employment' }
          : null;
      }
    },
    v2StorePosition: {
      updateMany: async ({
        where,
        data
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        assert.equal(where.storeId, 'shop');
        assert.deepEqual(where.store, {
          deletedAt: null,
          status: { not: 'CLOSED' }
        });
        assert.equal(where.enabled, true);
        assert.equal(where.deletedAt, null);
        assert.deepEqual(data, {
          dayRequired: 3,
          nightRequired: 0,
          updatedBy: user.id
        });
        return {
          count:
            where.id === 'floor' &&
            where.dayRequired === 1 &&
            where.nightRequired === 1
              ? 1
              : 0
        };
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.storeId, period.storeId);
        assert.deepEqual(where.store, {
          deletedAt: null,
          status: { not: 'CLOSED' }
        });
        assert.equal(where.enabled, true);
        assert.equal(where.deletedAt, null);
        return where.id === 'floor' || where.id === 'cashier'
          ? { id: where.id }
          : null;
      }
    },
    v2ScheduleAssignment: {
      findUnique: async () => assignment,
      findMany: async () =>
        hasRegular
          ? [assignment]
          : conflict
            ? [{ overtime: true, isRest: false }]
            : [],
      findFirst: async () => (conflict ? { id: 'ot' } : null),
      create: async ({ data }: { data: (typeof writes)[number] }) => {
        writes.push(data);
        return data;
      },
      update: async ({ data }: { data: unknown }) => data
    }
  };
  const db = {
    v2StoreShift: { create: async ({ data }: { data: unknown }) => data },
    $transaction: (
      work: (client: typeof tx) => Promise<unknown>,
      options: { isolationLevel: string }
    ) => {
      assert.equal(options.isolationLevel, 'Serializable');
      return work(tx);
    }
  } as unknown as PrismaService;
  const svc = new V2OperationsService(db, {} as ConfigService);
  const staffing = {
    positionId: 'floor',
    dayRequired: 3,
    nightRequired: 0,
    previousDay: 1,
    previousNight: 1
  };
  const saveStaffing = (positions: (typeof staffing)[], store = 'shop') =>
    svc.saveStaffing(store, { positions }, user);
  assert.deepEqual(await saveStaffing([staffing]), { changed: 1 });
  await assert.rejects(saveStaffing([staffing], 'other'), /无权/);
  await assert.rejects(saveStaffing([staffing, staffing]), /重复/);
  await assert.rejects(
    saveStaffing([{ ...staffing, positionId: 'inactive' }]),
    /已变化/
  );
  await assert.rejects(
    saveStaffing([{ ...staffing, previousNight: 0 }]),
    /已变化/
  );
  assert.equal((await svc.createAssignment(input, user)).positionId, 'floor');
  await assert.rejects(
    svc.createAssignment(input, { ...user, accessibleStoreIds: [] }),
    /无权/
  );
  await assert.rejects(
    svc.createAssignment({ ...input, employeeId: 'non-member' }, user),
    /不属于/
  );
  await assert.rejects(
    svc.createAssignment({ ...input, positionId: 'other-shop' }, user),
    /不属于/
  );
  const change = { shiftId: 'day', positionId: 'cashier' };
  assert.equal(
    (await svc.updateAssignment('a', change, user)).positionId,
    'cashier'
  );
  await assert.rejects(
    svc.updateAssignment('a', { ...change, positionId: 'disabled' }, user),
    /有效岗位/
  );
  const quick = {
    employeeId: input.employeeId,
    positionId: 'floor',
    shiftId: 'day',
    isRest: false,
    days: [{ date: input.workDate }]
  };
  assert.deepEqual(await svc.scheduleDates(period.id, quick, user), {
    changed: 1
  });
  await assert.rejects(
    svc.scheduleDates(
      period.id,
      { ...quick, days: [...quick.days, ...quick.days] },
      user
    ),
    /重复/
  );
  await assert.rejects(
    svc.scheduleDates(period.id, quick, { ...user, accessibleStoreIds: [] }),
    /无权/
  );
  const mixed = {
    employeeId: input.employeeId,
    days: [
      {
        date: input.workDate,
        positionId: 'cashier',
        shiftId: 'day',
        isRest: false
      },
      {
        date: '2026-12-19',
        positionId: 'floor',
        shiftId: 'late',
        isRest: false
      },
      { date: '2026-12-20', positionId: 'floor', isRest: true }
    ]
  };
  period.endsOn = new Date('2026-12-20');
  writes.length = 0;
  assert.deepEqual(await svc.scheduleDates(period.id, mixed, user), {
    changed: 3
  });
  assert.deepEqual(
    writes.map((r) => [r.positionId, r.shiftId, r.isRest]),
    [
      ['cashier', 'day', false],
      ['floor', 'late', false],
      ['floor', null, true]
    ]
  );
  await assert.rejects(
    svc.scheduleDates(period.id, { ...quick, days: mixed.days }, user),
    /混用/
  );
  await assert.rejects(
    svc.scheduleDates(
      period.id,
      { ...mixed, days: [{ ...mixed.days[0], isRest: true }] },
      user
    ),
    /班次或休息/
  );
  const shift = {
    name: '晚班',
    code: 'LATE',
    startsAt: '18:30',
    endsAt: '02:15'
  };
  assert.equal(
    (await svc.saveStoreShift('shop', shift, user)).spansNextDay,
    true
  );
  assert.equal(
    (
      await svc.saveStoreShift(
        'shop',
        { ...shift, startsAt: '12:00', endsAt: '20:30' },
        user
      )
    ).spansNextDay,
    false
  );
  await assert.rejects(
    svc.saveStoreShift('shop', { ...shift, endsAt: shift.startsAt }, user),
    /不能相同/
  );
  period.endsOn = day;
  hasRegular = true;
  await assert.rejects(svc.scheduleDates(period.id, quick, user), /变化/);
  const snapshot = {
    date: input.workDate,
    assignmentId: assignment.id,
    updatedAt: assignment.updatedAt.toISOString()
  };
  await assert.rejects(
    svc.scheduleDates(
      period.id,
      { ...quick, days: [{ ...snapshot, updatedAt: day.toISOString() }] },
      user
    ),
    /变化/
  );
  assert.equal(
    (
      await svc.scheduleDates(
        period.id,
        { ...quick, days: [snapshot], isRest: true, shiftId: undefined },
        user
      )
    ).changed,
    1
  );
  assignment._count.attendanceCorrections = 1;
  await assert.rejects(
    svc.scheduleDates(period.id, { ...quick, days: [snapshot] }, user),
    /补卡/
  );
  assignment._count.attendanceCorrections = 0;
  hasRegular = false;
  conflict = true;
  await assert.rejects(svc.createAssignment(input, user), /加班/);
  await assert.rejects(svc.updateAssignment('a', change, user), /加班/);
  assert.equal(
    (await svc.updateAssignment('a', { isRest: true }, user)).isRest,
    true
  );
  assignment._count.attendancePunches = 1;
  await assert.rejects(svc.updateAssignment('a', change, user), /打卡/);
  period.status = 'PUBLISHED';
  await assert.rejects(svc.scheduleDates(period.id, quick, user), /草稿/);
  period.status = 'LOCKED';
  await assert.rejects(svc.createAssignment(input, user), /锁定/);
  await assert.rejects(svc.updateAssignment('a', change, user), /锁定/);
  console.log('Store position scheduling checks passed');
}
void run();
