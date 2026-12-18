// Each painted day owns its choice. The active picker is only a tool for future taps.
export type DateChoice = { positionId: string; shiftValue: string };
export type DatePlan = Record<string, DateChoice>;

export function paintDates(
  plan: DatePlan,
  dates: string[],
  choice: DateChoice,
  fillOnly = false
) {
  const next = { ...plan };
  for (const date of dates) {
    const current = plan[date];
    if (fillOnly && current) continue;
    if (
      current?.shiftValue === choice.shiftValue &&
      (choice.shiftValue === 'REST' || current.positionId === choice.positionId)
    ) {
      delete next[date];
    } else next[date] = { ...choice };
  }
  return next;
}

type Assignment = {
  id: string;
  updatedAt: string;
  isRest: boolean;
  shift: { id: string } | null;
  position: { id: string };
};

export function dateChanges(
  days: Array<{ date: string; assignment?: Assignment }>,
  plan: DatePlan
) {
  return days.flatMap(({ date, assignment }) => {
    const choice = plan[date];
    if (!choice) return [];
    const isRest = choice.shiftValue === 'REST';
    if (
      assignment &&
      (isRest
        ? assignment.isRest
        : assignment.position.id === choice.positionId &&
          assignment.shift?.id === choice.shiftValue)
    )
      return [];
    return [
      {
        date,
        assignmentId: assignment?.id,
        updatedAt: assignment?.updatedAt,
        positionId: choice.positionId,
        shiftId: isRest ? undefined : choice.shiftValue,
        isRest
      }
    ];
  });
}
