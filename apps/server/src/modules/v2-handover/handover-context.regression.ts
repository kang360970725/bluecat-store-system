import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import type { CurrentUser } from '@bluecat/shared';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import { HandoverContextService } from './handover-context.service';

const user: CurrentUser = {
  id: 'account',
  employeeId: 'employee',
  sessionVersion: 2,
  storeId: 'sample',
  username: 'sample',
  nickname: '演练员工',
  orgId: null,
  positionId: null,
  accessibleStoreIds: ['sample'],
  roles: [],
  permissions: []
};
const day = (date: string) => new Date(date + 'T00:00:00Z');
const first = day('2026-12-31');
const now = new Date('2027-01-01T08:59:00+08:00');
const shift = { startsAt: '21:00', endsAt: '09:00', spansNextDay: true };
const row = {
  id: 'overnight',
  workDate: first,
  positionId: 'floor',
  position: { name: '外场' },
  period: { store: { name: '演练店' } },
  shift,
  attendancePunches: [{ kind: 'IN', terminalId: 'hidden' }]
};

async function verify() {
  let lookups = 0;
  let queries = 0;
  let stale = false;
  let startedOn = first;
  const db = {
    v2Account: {
      async findFirst({ where, select }: Prisma.V2AccountFindFirstArgs) {
        lookups++;
        assert.deepEqual(where, {
          id: 'account',
          employeeId: 'employee',
          status: 'ACTIVE',
          deletedAt: null,
          mustChangePassword: false,
          sessionVersion: 2,
          employee: { deletedAt: null, status: 'ACTIVE' }
        });
        assert.deepEqual(Object.keys(select!), ['employee']);
        return stale
          ? null
          : { employee: { employments: [{ startedOn, endedOn: null }] } };
      }
    },
    v2ScheduleAssignment: {
      async findMany({
        where,
        select
      }: Prisma.V2ScheduleAssignmentFindManyArgs) {
        queries++;
        assert.deepEqual(where, {
          employeeId: 'employee',
          isRest: false,
          workDate: { gte: first, lte: day('2027-01-02') },
          period: {
            storeId: 'sample',
            status: { in: ['PUBLISHED', 'LOCKED'] },
            store: { deletedAt: null, status: 'OPERATING' }
          },
          position: { storeId: 'sample', deletedAt: null, enabled: true },
          shift: { storeId: 'sample', deletedAt: null }
        });
        assert.deepEqual(select?.attendancePunches, {
          where: { storeId: 'sample', employeeId: 'employee' },
          select: { kind: true }
        });
        return [
          {
            ...row,
            id: 'next',
            workDate: day('2027-01-01'),
            attendancePunches: []
          },
          { ...row, id: 'missing', shift: null },
          { ...row, id: 'invalid', shift: { ...shift, spansNextDay: false } },
          row
        ];
      }
    }
  };
  const service = new HandoverContextService(db as unknown as PrismaService);
  const read = (changes: Partial<CurrentUser> = {}, time = now) =>
    service.forEmployee({ ...user, ...changes }, 'sample', time);
  for (const changes of [
    { employeeId: null },
    { accessibleStoreIds: ['other'] },
    { employeeTestSession: true },
    { employeeTestAuthorizedBy: 'admin' },
    { mustChangePassword: true }
  ]) {
    await assert.rejects(read(changes), ForbiddenException);
  }
  assert.equal(lookups, 0);
  stale = true;
  await assert.rejects(read(), ForbiddenException);
  stale = false;
  startedOn = day('2027-01-02');
  await assert.rejects(read(), ForbiddenException);
  assert.equal(queries, 0);
  startedOn = first;
  const result = await read();
  assert.deepEqual(
    result.assignments.map((a) => a.phase),
    ['CURRENT', 'UPCOMING']
  );
  assert.deepEqual(result.assignments[0], {
    assignmentId: 'overnight',
    storeId: 'sample',
    storeName: '演练店',
    positionId: 'floor',
    positionName: '外场',
    workDate: '2026-12-31',
    startsAt: '2026-12-31T13:00:00.000Z',
    endsAt: '2027-01-01T01:00:00.000Z',
    phase: 'CURRENT',
    hasInPunch: true,
    hasOutPunch: false
  });
  assert.equal(result.assignments[1].hasInPunch, false);
  assert.equal(
    (await read({}, new Date('2027-01-01T09:00:00+08:00'))).assignments[0]
      .phase,
    'ENDED'
  );
  startedOn = day('2027-01-01');
  assert.deepEqual(
    (await read()).assignments.map((a) => a.assignmentId),
    ['next']
  );
  console.log('Handover self-service context regression passed');
}
void verify().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
