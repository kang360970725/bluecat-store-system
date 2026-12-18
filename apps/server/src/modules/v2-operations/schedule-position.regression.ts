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
        assert.deepEqual(where.startedOn, { lte: day });
        assert.deepEqual(where.OR, [
          { endedOn: null },
          { endedOn: { gte: day } }
        ]);
        return where.employeeId === input.employeeId
          ? { id: 'cashier-employment' }
          : null;
      }
    },
    v2StorePosition: {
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
      create: async ({ data }: { data: unknown }) => data,
      update: async ({ data }: { data: unknown }) => data
    }
  };
  const db = {
    $transaction: (
      work: (client: typeof tx) => Promise<unknown>,
      options: { isolationLevel: string }
    ) => {
      assert.equal(options.isolationLevel, 'Serializable');
      return work(tx);
    }
  } as unknown as PrismaService;
  const svc = new V2OperationsService(db, {} as ConfigService);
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
