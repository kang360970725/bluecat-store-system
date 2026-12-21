const hourMetrics = new Set(['SESSION_HOURS', 'HOURS_PER_MACHINE_DAY', 'UTILIZATION_RATE', 'HOURS_PER_SESSION']);
type Side = 'current' | 'previous';

// A capacity violation is a review signal. Never cap hours or infer a replacement.
export function exceedsPeriodCapacity(
  payload: Record<string, unknown>, start: string, end: string, side: Side = 'current'
) {
  if (!Array.isArray(payload.groups)) return false;
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
  const count = Number(side === 'previous' ? payload.previousMachineCount ?? payload.machineCount : payload.machineCount);
  const machineDays = Number(side === 'previous' ? payload.previousMachineDays : payload.machineDays);
  const capacity = Math.min(count * days, Number.isFinite(machineDays) ? machineDays : Infinity) * 24;
  return payload.groups.some(group => Array.isArray(group?.metrics) &&
    group.metrics.some((metric: { code: string } & Partial<Record<Side, number>>) => {
      const value = metric[side];
      if (value == null || !hourMetrics.has(metric.code)) return false;
      if (!Number.isFinite(value) || value < 0) return true;
      if (metric.code === 'UTILIZATION_RATE') return value > 1;
      if (metric.code === 'HOURS_PER_MACHINE_DAY') return value > 24;
      return metric.code === 'SESSION_HOURS' && (!(capacity > 0) || value > capacity);
    }));
}

// Used on generation, historical reads and image rendering (including archived retries).
export function guardReportHours<T extends Record<string, unknown>>(report: T): T {
  const current = exceedsPeriodCapacity(report, String(report.startDate), String(report.endDate));
  const previous = exceedsPeriodCapacity(report, String(report.previousStartDate), String(report.previousEndDate), 'previous');
  if ((!current && !previous) || !Array.isArray(report.groups)) return report;
  return {
    ...report, usageReview: true, pricingEligible: false,
    usageBlocked: current && previous ? '本期及上期' : current ? '本期' : '上期',
    groups: report.groups.map(group => !Array.isArray(group?.metrics) ? group : ({
      ...group,
      metrics: group.metrics.map((item: { code: string; current: number | null; previous: number | null }) => {
        if (!hourMetrics.has(item.code)) return item;
        const values = { previous: previous ? null : item.previous, current: current ? null : item.current };
        return { ...item, ...values, changeRate: null, available: values.current != null || values.previous != null };
      })
    }))
  };
}
