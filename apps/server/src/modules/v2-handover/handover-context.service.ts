import { ForbiddenException, Injectable } from '@nestjs/common';
import type { CurrentUser, HandoverContext } from '@bluecat/shared';
import { PrismaService } from '../../database/prisma.service';
import { shiftBounds } from '../v2-attendance/attendance-code';

const DAY = 86_400_000;

@Injectable()
export class HandoverContextService {
  constructor(private readonly prisma: PrismaService) {}

  // Only roster candidates. There is no custody, attendance or approval grant here.
  async forEmployee(
    user: CurrentUser,
    storeId: string,
    now = new Date()
  ): Promise<HandoverContext> {
    if (
      !user.employeeId ||
      user.employeeTestSession ||
      user.employeeTestAuthorizedBy ||
      user.mustChangePassword ||
      !user.accessibleStoreIds.includes(storeId)
    ) {
      throw new ForbiddenException('请使用有本店权限的本人账号');
    }
    const date = new Date(now.getTime() + 8 * 3_600_000);
    date.setUTCHours(0, 0, 0, 0);
    const first = new Date(date.getTime() - DAY);
    const last = new Date(date.getTime() + DAY);
    const account = await this.prisma.v2Account.findFirst({
      where: {
        id: user.id,
        employeeId: user.employeeId,
        status: 'ACTIVE',
        deletedAt: null,
        mustChangePassword: false,
        sessionVersion: user.sessionVersion ?? 0,
        employee: { deletedAt: null, status: 'ACTIVE' }
      },
      select: {
        employee: {
          select: {
            employments: {
              where: {
                storeId,
                deletedAt: null,
                startedOn: { lte: last },
                OR: [{ endedOn: null }, { endedOn: { gte: first } }]
              },
              select: { startedOn: true, endedOn: true }
            }
          }
        }
      }
    });
    const jobs = account?.employee?.employments;
    if (
      !jobs?.some(
        (job) => job.startedOn <= date && (!job.endedOn || job.endedOn >= date)
      )
    )
      throw new ForbiddenException('当前任职无法核实');
    const rows = await this.prisma.v2ScheduleAssignment.findMany({
      where: {
        employeeId: user.employeeId,
        isRest: false,
        workDate: { gte: first, lte: last },
        period: {
          storeId,
          status: { in: ['PUBLISHED', 'LOCKED'] },
          store: { deletedAt: null, status: 'OPERATING' }
        },
        position: { storeId, deletedAt: null, enabled: true },
        // A shift version may be disabled after publication. Keep the referenced times.
        shift: { storeId, deletedAt: null }
      },
      select: {
        id: true,
        workDate: true,
        positionId: true,
        position: { select: { name: true } },
        period: { select: { store: { select: { name: true } } } },
        shift: { select: { startsAt: true, endsAt: true, spansNextDay: true } },
        attendancePunches: {
          where: { storeId, employeeId: user.employeeId },
          select: { kind: true }
        }
      }
    });
    const assignments: HandoverContext['assignments'] = [];
    for (const row of rows) {
      if (
        !row.shift ||
        !jobs.some(
          (job) =>
            job.startedOn <= row.workDate &&
            (!job.endedOn || job.endedOn >= row.workDate)
        )
      )
        continue;
      const { starts, ends } = shiftBounds(row.workDate, row.shift);
      if (!(ends > starts)) continue;
      assignments.push({
        assignmentId: row.id,
        storeId,
        storeName: row.period.store.name,
        positionId: row.positionId,
        positionName: row.position.name,
        workDate: row.workDate.toISOString().slice(0, 10),
        startsAt: new Date(starts).toISOString(),
        endsAt: new Date(ends).toISOString(),
        phase: +now < starts ? 'UPCOMING' : +now < ends ? 'CURRENT' : 'ENDED',
        hasInPunch: row.attendancePunches.some((p) => p.kind === 'IN'),
        hasOutPunch: row.attendancePunches.some((p) => p.kind === 'OUT')
      });
    }
    assignments.sort(
      (a, b) =>
        a.startsAt.localeCompare(b.startsAt) ||
        a.assignmentId.localeCompare(b.assignmentId)
    );
    return { asOf: now.toISOString(), assignments };
  }
}
