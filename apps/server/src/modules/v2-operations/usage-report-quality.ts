// Review flags are a read-time overlay. Historical reports and operator notes stay intact.
export function exceedsPeriodCapacity(
  payload: Record<string, unknown>,
  start: string,
  end: string
) {
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
  const count = Number(payload.machineCount);
  if (!Array.isArray(payload.groups)) return false;
  const metric = payload.groups
    .flatMap((group) => Array.isArray(group?.metrics) ? group.metrics : [])
    .find((item) => item?.code === 'SESSION_HOURS');
  if (metric?.current == null) return false;
  return !(count > 0 && days > 0) || Number(metric.current) > count * 24 * days;
}
