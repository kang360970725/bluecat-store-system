import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma, V2SchedulePeriod } from '@prisma/client';
import type { SavePersonalScheduleDto } from './dto';

type Db = Prisma.TransactionClient;
type Step = { positionId: string; shiftId: string | null };
type Period = Pick<V2SchedulePeriod, 'id' | 'storeId' | 'startsOn' | 'endsOn'>;
const DAY = 86400000;

export function cycleIndex(date: Date, anchor: Date, length: number) {
  const elapsed = Math.floor((date.getTime() - anchor.getTime()) / DAY);
  return ((elapsed % length) + length) % length;
}

function readCycle(value: unknown): Step[] {
  if (!Array.isArray(value) || !value.length || value.length > 31)
    throw new BadRequestException('个人排班周期应为 1 至 31 天');
  const steps: Step[] = value.map((item) => {
    if (
      !item ||
      typeof item.positionId !== 'string' ||
      !item.positionId ||
      !(
        item.shiftId === null ||
        (typeof item.shiftId === 'string' && item.shiftId)
      )
    )
      throw new BadRequestException('请为每一天选择岗位和班次或休息');
    return { positionId: item.positionId, shiftId: item.shiftId };
  });
  if (!steps.some((d) => d.shiftId))
    throw new BadRequestException('周期内至少有一天上班');
  return steps;
}

async function resources(db: Db, storeId: string) {
  const where = {
    storeId,
    enabled: true,
    deletedAt: null,
    store: { deletedAt: null, status: { not: 'CLOSED' as const } }
  };
  const [positions, shifts] = await Promise.all([
    db.v2StorePosition.findMany({ where, select: { id: true } }),
    db.v2StoreShift.findMany({
      where,
      select: { id: true, startsAt: true, endsAt: true, spansNextDay: true }
    })
  ]);
  return {
    positions: new Set(positions.map((p) => p.id)),
    shifts: new Map(shifts.map((s) => [s.id, s]))
  };
}
type Resources = Awaited<ReturnType<typeof resources>>;
function issue(steps: Step[], catalog: Resources) {
  for (const [i, d] of steps.entries()) {
    if (!catalog.positions.has(d.positionId)) return '岗位已停用或不属于本店';
    if (d.shiftId === null) continue;
    const shift = catalog.shifts.get(d.shiftId);
    if (!shift) return '班次已停用或不属于本店';
    const next = catalog.shifts.get(
      steps[(i + 1) % steps.length].shiftId ?? ''
    );
    if (shift.spansNextDay && next && shift.endsAt > next.startsAt)
      return '第 ' + (i + 1) + ' 天的跨夜班与下一班重叠';
  }
  return null;
}

// Take the latest effective revision per person, including employees with multiple positions.
export async function personalRules(
  db: Db,
  period: Period,
  employeeId?: string
) {
  const rules = await db.v2PersonalScheduleRule.findMany({
    where: {
      effectiveOn: { lte: period.startsOn },
      employment: {
        employeeId,
        storeId: period.storeId,
        deletedAt: null,
        endedOn: null,
        startedOn: { lte: period.endsOn },
        employee: { status: 'ACTIVE', deletedAt: null }
      }
    },
    include: { employment: { select: { employeeId: true, startedOn: true } } },
    orderBy: [{ effectiveOn: 'desc' }, { id: 'desc' }]
  });
  if (!rules.length) return [];
  const catalog = await resources(db, period.storeId);
  const seen = new Set<string>();
  return rules.flatMap((r) => {
    const id = r.employment.employeeId;
    if (seen.has(id)) return [];
    seen.add(id);
    const cycle = readCycle(r.cycle);
    return [
      {
        id: r.id,
        employeeId: id,
        employmentId: r.employmentId,
        startedOn: r.employment.startedOn,
        cycleStartsOn: r.cycleStartsOn,
        anchorOn: r.anchorOn,
        effectiveOn: r.effectiveOn,
        cycle,
        problem: issue(cycle, catalog)
      }
    ];
  });
}
type Rule = Awaited<ReturnType<typeof personalRules>>[number];

function rowsFor(period: Period, rule: Rule, actor: string) {
  const rows: Prisma.V2ScheduleAssignmentCreateManyInput[] = [];
  for (
    let day = Math.max(
      period.startsOn.getTime(),
      rule.startedOn.getTime(),
      rule.cycleStartsOn?.getTime() ?? -Infinity
    );
    day <= period.endsOn.getTime();
    day += DAY
  ) {
    const workDate = new Date(day);
    const step =
      rule.cycle[cycleIndex(workDate, rule.anchorOn, rule.cycle.length)];
    rows.push({
      periodId: period.id,
      employeeId: rule.employeeId,
      personalRuleId: rule.id,
      workDate,
      positionId: step.positionId,
      shiftId: step.shiftId,
      isRest: step.shiftId === null,
      createdBy: actor,
      updatedBy: actor
    });
  }
  return rows;
}

export async function populatePersonalSchedules(
  db: Db,
  period: Period,
  actor: string
) {
  const rules = await personalRules(db, period);
  const data = rules.flatMap((r) =>
    r.problem ? [] : rowsFor(period, r, actor)
  );
  if (data.length) await db.v2ScheduleAssignment.createMany({ data });
}

export async function savePersonalSchedule(
  db: Db,
  period: Period,
  dto: SavePersonalScheduleDto,
  actor: string
) {
  const job = await db.v2Employment.findFirst({
    where: {
      id: dto.employmentId,
      storeId: period.storeId,
      deletedAt: null,
      endedOn: null,
      startedOn: { lte: period.endsOn },
      employee: { status: 'ACTIVE', deletedAt: null }
    },
    select: { id: true, employeeId: true, startedOn: true }
  });
  if (!job) throw new BadRequestException('员工未在本店任职或尚未入职');
  const cycle = readCycle(dto.cycle);
  if (
    !Number.isInteger(dto.phase) ||
    dto.phase < 0 ||
    dto.phase >= cycle.length
  )
    throw new BadRequestException('请选择有效的起始轮次');
  const prior = (await personalRules(db, period, job.employeeId))[0];
  if ((prior?.id ?? 0) !== dto.expectedRuleId)
    throw new ConflictException('个人规则已变更，请刷新后重试');
  const problem = issue(cycle, await resources(db, period.storeId));
  if (problem) throw new BadRequestException(problem);
  // effectiveOn identifies the period revision. Only regenerate from the chosen day.
  const first = Math.max(period.startsOn.getTime(), job.startedOn.getTime());
  const cycleStartsOn = dto.cycleStartsOn
    ? new Date(dto.cycleStartsOn)
    : new Date(first);
  if (
    !Number.isFinite(cycleStartsOn.getTime()) ||
    (dto.cycleStartsOn &&
      cycleStartsOn.toISOString().slice(0, 10) !== dto.cycleStartsOn) ||
    cycleStartsOn.getTime() < first ||
    cycleStartsOn > period.endsOn
  )
    throw new BadRequestException('循环开始日期须在本期及当前任职范围内');
  const anchorOn = new Date(cycleStartsOn.getTime() - dto.phase * DAY);
  const rule = await db.v2PersonalScheduleRule.create({
    data: {
      employmentId: job.id,
      effectiveOn: period.startsOn,
      cycleStartsOn,
      anchorOn,
      cycle,
      createdBy: actor
    }
  });
  const next = await db.v2PersonalScheduleRule.findFirst({
    where: {
      employment: { employeeId: job.employeeId, storeId: period.storeId },
      effectiveOn: { gt: period.startsOn }
    },
    orderBy: { effectiveOn: 'asc' },
    select: { effectiveOn: true }
  });
  const drafts = await db.v2SchedulePeriod.findMany({
    where: {
      storeId: period.storeId,
      status: 'DRAFT',
      startsOn: { gte: period.startsOn, lt: next?.effectiveOn }
    },
    orderBy: { startsOn: 'asc' }
  });
  const existing = await db.v2ScheduleAssignment.findMany({
    where: {
      periodId: { in: drafts.map((p) => p.id) },
      workDate: { gte: cycleStartsOn },
      employeeId: job.employeeId
    },
    select: {
      id: true,
      periodId: true,
      workDate: true,
      personalRuleId: true,
      lockedAt: true,
      overtime: true,
      _count: {
        select: { attendanceCorrections: true, attendancePunches: true }
      }
    }
  });
  const overrides = new Set(dto.overrides?.map((d) => d.date));
  const blocked = new Set<number>();
  const remove: string[] = [];
  for (const row of existing) {
    if (row.overtime || row.workDate < cycleStartsOn) continue;
    if (
      row.lockedAt ||
      row._count.attendanceCorrections ||
      row._count.attendancePunches
    )
      throw new BadRequestException('该员工已有锁定或考勤记录，无法重新排班');
    if (
      overrides.has(row.workDate.toISOString().slice(0, 10)) ||
      (!row.personalRuleId &&
        !(dto.replaceManual && row.periodId === period.id))
    ) {
      blocked.add(row.workDate.getTime());
      continue;
    }
    remove.push(row.id);
  }
  const data = drafts
    .flatMap((d) =>
      rowsFor(
        d,
        {
          ...rule,
          employeeId: job.employeeId,
          startedOn: job.startedOn,
          cycle,
          problem: null
        },
        actor
      )
    )
    .filter((row) => !blocked.has(new Date(row.workDate).getTime()));
  const overtime = new Set(
    existing.filter((a) => a.overtime).map((a) => a.workDate.getTime())
  );
  if (
    data.some(
      (row) => !row.isRest && overtime.has(new Date(row.workDate).getTime())
    )
  )
    throw new BadRequestException('个人排班与已有加班冲突，请先调整');
  if (remove.length)
    await db.v2ScheduleAssignment.deleteMany({ where: { id: { in: remove } } });
  if (data.length) await db.v2ScheduleAssignment.createMany({ data });
  return {
    ruleId: rule.id,
    generated: data.length,
    preserved: blocked.size,
    drafts: drafts.length
  };
}
