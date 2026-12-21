import type { V2ScheduleDetail, V2ScheduleOptions } from '@/api/v2-operations';

type Assignment = V2ScheduleDetail['assignments'][number];
type Position = V2ScheduleOptions['positions'][number];
export type CoverageShift = 'day' | 'night';
export type PositionColumn = Position & { active: boolean };
type Slot = {
  position: PositionColumn;
  day: Assignment[];
  night: Assignment[];
  other: Assignment[];
};

// Classify the saved shift, including historical versions. Store hours vary.
export function shiftBucket(
  shift: Pick<NonNullable<Assignment['shift']>, 'name' | 'code'> | null
): CoverageShift | 'other' {
  if (!shift) return 'other';
  const name = shift.name.trim();
  if (/晚班|夜班|^(晚|夜)$/.test(name)) return 'night';
  if (/白班|早班|^日班|^(白|早)$/.test(name)) return 'day';
  if (/中班|高峰班/.test(name)) return 'other';
  const text = name + ' ' + shift.code;
  if (/(?:^|[^a-z])(night|evening)(?![a-z])/i.test(text)) return 'night';
  if (/(?:^|[^a-z])(day|morning)(?![a-z])/i.test(text)) return 'day';
  return 'other';
}

export function requiredStaff(position: Position, kind: CoverageShift) {
  return (kind === 'day' ? position.dayRequired : position.nightRequired) ?? 1;
}

export function staffingGap(
  position: PositionColumn,
  kind: CoverageShift,
  entries: Assignment[]
) {
  if (!position.active) return 0;
  const people = new Set(entries.map((a) => a.employee.id));
  return Math.max(0, requiredStaff(position, kind) - people.size);
}

export function buildPositionMonth(
  dates: string[],
  positions: Position[],
  assignments: Assignment[]
) {
  const included = new Set(dates);
  const catalog = new Map<string, PositionColumn>(
    positions.map((p) => [p.id, { ...p, active: true }])
  );
  const working = assignments.filter(
    (a) => !a.isRest && included.has(a.workDate.slice(0, 10))
  );
  for (const { position } of working) {
    if (!catalog.has(position.id))
      catalog.set(position.id, { ...position, active: false });
  }
  const columns = [...catalog.values()];
  const grid = new Map(
    dates.map((date) => [
      date,
      new Map<string, Slot>(
        columns.map((position) => [
          position.id,
          { position, day: [], night: [], other: [] }
        ])
      )
    ])
  );
  for (const a of working) {
    const slot = grid.get(a.workDate.slice(0, 10))!.get(a.position.id)!;
    slot[shiftBucket(a.shift)].push(a);
  }
  return { columns, grid };
}

export function monthCoverage(
  month: ReturnType<typeof buildPositionMonth>,
  positionId: string
) {
  const columns = month.columns.filter(
    (p) => !positionId || p.id === positionId
  );
  let dayGaps = 0,
    nightGaps = 0;
  const rows = Array.from(month.grid, ([date, slots]) => {
    const cells = columns.map((p) => {
      const slot = slots.get(p.id)!;
      return {
        ...slot,
        gaps: {
          day: staffingGap(p, 'day', slot.day),
          night: staffingGap(p, 'night', slot.night)
        }
      };
    });
    const missingDay = cells.reduce((n, c) => n + c.gaps.day, 0);
    const missingNight = cells.reduce((n, c) => n + c.gaps.night, 0);
    dayGaps += missingDay;
    nightGaps += missingNight;
    return {
      date,
      cells,
      gaps: missingDay + missingNight,
      weekday: '日一二三四五六'[new Date(date).getUTCDay()]
    };
  });
  return { columns, rows, dayGaps, nightGaps };
}
