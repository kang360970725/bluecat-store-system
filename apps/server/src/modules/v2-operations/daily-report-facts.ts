import { classifyReportProductCategories, roundMetric } from './operations-dashboard.metrics';
import { isReportRedemption, isSourceRedemption, type ReportRedemptionStatus } from './operations-report-rankings';

type Shift = {
  shiftStartedAt: Date;
  shiftEndedAt: Date;
  handedOverAt: Date;
  netFeeIncome: unknown;
  rental: unknown;
  productSales: unknown;
  storeShift: { name: string } | null;
};

type Redemption = ReportRedemptionStatus & { operatedAt: Date; amount: unknown };
export type DailyProductSale = {
  occurredAt: string | null;
  categoryName: string | null;
  amount: number;
  sourceHash?: string;
  sourceRecordId?: string;
  capturedAt?: string;
  orderStatus?: string | null;
  isAllRefund?: boolean;
};

const shiftNames = [['白班'], ['夜班', '晚班']];

function sourceTime(text: string | null | undefined) {
  if (!text) return Number.NaN;
  const normalized = text.trim().replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(normalized)) return Number.NaN;
  return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : normalized + '+08:00');
}

function latestProductSales(rows: DailyProductSale[]) {
  const versions = new Map<string, DailyProductSale>();
  const unkeyed: DailyProductSale[] = [];
  for (const row of rows) {
    if (!row.sourceRecordId) {
      unkeyed.push(row);
      continue;
    }
    const previous = versions.get(row.sourceRecordId);
    if (!previous || (sourceTime(row.capturedAt) || 0) >= (sourceTime(previous.capturedAt) || 0))
      versions.set(row.sourceRecordId, row);
  }
  return [...versions.values(), ...unkeyed].filter((row) => {
    const status = row.orderStatus?.trim().toUpperCase();
    return !row.isAllRefund && (!status || ['2', 'COMPLETED', 'FINISHED'].includes(status));
  });
}

export function dailyReportShiftFacts(shifts: Shift[], redemptions: Redemption[], sales: DailyProductSale[] | null) {
  const groups = shiftNames.map((names) => shifts.filter((shift) => names.includes(shift.storeShift?.name ?? '')));
  const assignedSales: DailyProductSale[][] = [[], []];
  const assignedRedemptions: Redemption[][] = [[], []];
  const ambiguousProducts = [false, false];
  const ambiguousRedemptions = [false, false];
  function assign<T>(record: T, timestamp: number, buckets: T[][], ambiguous: boolean[]) {
    const matches = groups.flatMap((group, index) => group.some((shift) =>
      timestamp >= shift.shiftStartedAt.getTime() && timestamp < shift.shiftEndedAt.getTime()
    ) ? [index] : []);
    if (matches.length === 1) buckets[matches[0]].push(record);
    if (matches.length > 1) matches.forEach((index) => { ambiguous[index] = true; });
  }
  for (const row of latestProductSales(sales ?? [])) assign(row, sourceTime(row.occurredAt), assignedSales, ambiguousProducts);
  for (const row of redemptions.filter(isSourceRedemption)) assign(row, row.operatedAt.getTime(), assignedRedemptions, ambiguousRedemptions);
  const facts = groups.map((matched, index) => {
    const label = index === 0 ? '白班' : '晚班';
    const latestHandover = matched.reduce<Date | null>((latest, shift) =>
      !latest || shift.handedOverAt > latest ? shift.handedOverAt : latest, null);
    if (!latestHandover) return { label, amounts: Array<null>(7).fill(null), handedOverAt: null };
    const sum = (field: 'netFeeIncome' | 'rental' | 'productSales') => matched.reduce((total, shift) => total + Number(shift[field]), 0);
    const productAmounts = assignedSales[index];
    const productTotal = productAmounts.reduce((total, row) => total + row.amount, 0);
    const productCovered = sales !== null && !ambiguousProducts[index] && Math.abs(sum('productSales') - productTotal) < 0.011;
    const categories: Record<string, number> = Object.create(null);
    let snacks: number | null = null;
    let errands: number | null = null;
    for (const row of productAmounts) {
      const category = row.categoryName ?? '未分类';
      if (category.includes('跑腿')) errands = (errands ?? 0) + row.amount;
      else if (category.includes('零食')) snacks = (snacks ?? 0) + row.amount;
      else categories[category] = (categories[category] ?? 0) + row.amount;
    }
    const { drinks, food } = classifyReportProductCategories(categories);
    const ota = assignedRedemptions[index];
    return {
      label, handedOverAt: latestHandover.toISOString(),
      amounts: [
        roundMetric(sum('netFeeIncome')),
        !ambiguousRedemptions[index] && ota.length ? roundMetric(ota.filter(isReportRedemption).reduce((total, row) => total + Number(row.amount), 0)) : null,
        productCovered ? drinks : null, productCovered ? food : null, roundMetric(sum('rental')),
        productCovered && snacks !== null ? roundMetric(snacks) : null,
        productCovered && errands !== null ? roundMetric(errands) : null
      ]
    };
  });
  return {
    shifts: facts,
    hasAmbiguousSales: ambiguousProducts.some(Boolean) || ambiguousRedemptions.some(Boolean),
    productReferences: assignedSales.flat().map(({ sourceRecordId, sourceHash }) => ({
      recordId: sourceRecordId ?? null, hash: sourceHash ?? null
    }))
  };
}

export function dailyHandoverWindow<T extends Shift>(shifts: T[], date: string, dateAfter: string, cutoff: string) {
  function boundary(day: string) {
    const planned = new Date(`${day}T${cutoff}:00+08:00`);
    const morningStart = new Date(`${day}T06:00:00+08:00`);
    const morningEnd = new Date(`${day}T12:00:00+08:00`);
    const actual = shifts.filter((shift) => shiftNames[1].includes(shift.storeShift?.name ?? '') &&
      shift.handedOverAt >= morningStart && shift.handedOverAt < morningEnd)
      .sort((a, b) => Math.abs(+a.handedOverAt - +planned) - Math.abs(+b.handedOverAt - +planned) ||
        +b.handedOverAt - +a.handedOverAt)[0]?.handedOverAt;
    return { value: actual ?? planned, actual: Boolean(actual) };
  }
  const start = boundary(date);
  const end = boundary(dateAfter);
  return {
    start, end,
    shifts: shifts.filter(({ handedOverAt }) =>
      (start.actual ? handedOverAt > start.value : handedOverAt >= start.value) &&
      (end.actual ? handedOverAt <= end.value : handedOverAt < end.value)
    )
  };
}

export function dailyCalendarFacts(
  start: Date, end: Date, settled: Pick<Shift, 'netFeeIncome' | 'rental' | 'productSales'> | null,
  redemptions: Redemption[], sales: DailyProductSale[] | null
) {
  const facts = dailyReportShiftFacts([{
    storeShift: { name: '白班' }, shiftStartedAt: start, shiftEndedAt: end, handedOverAt: end,
    netFeeIncome: settled?.netFeeIncome ?? 0, rental: settled?.rental ?? 0, productSales: settled?.productSales ?? NaN
  }], redemptions, sales);
  const row = facts.shifts[0];
  if (!settled) {
    row.amounts[0] = null;
    row.amounts[4] = null;
  }
  return { ...facts, shifts: [{ ...row, label: '全天合计', handedOverAt: null }] };
}

export function isCalendarSettlement(payload: unknown, date: string, dateAfter: string) {
  if (!payload || typeof payload !== 'object') return false;
  const { data_start_time, data_end_time } = payload as Record<string, unknown>;
  const start = typeof data_start_time === 'string' ? sourceTime(data_start_time) : NaN;
  const end = typeof data_end_time === 'string' ? sourceTime(data_end_time) : NaN;
  const midnight = +new Date(`${dateAfter}T00:00:00+08:00`);
  return start === +new Date(`${date}T00:00:00+08:00`) && end >= midnight - 1000 && end <= midnight;
}
