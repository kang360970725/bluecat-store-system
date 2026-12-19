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
  externalCategoryId?: string | null;
  amount: number;
  sourceHash?: string;
  sourceRecordId?: string;
  capturedAt?: string;
  orderStatus?: string | null;
  isAllRefund?: boolean;
  orderId?: string | null;
  productName?: string | null;
};

export type DailyProductRefund = {
  sourceRecordId: string;
  refundId: string;
  orderId: string;
  productName: string;
  categoryName: string;
  paidAt: string;
  initiatedAt: string;
  refundedAt: string;
  capturedAt: string;
  status: string;
  amount: string;
  sourceHash: string;
};

const shiftNames = [['白班'], ['夜班', '晚班']];

function sourceTime(text: string | null | undefined) {
  if (!text) return Number.NaN;
  const normalized = text.trim().replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(normalized)) return Number.NaN;
  return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : normalized + '+08:00');
}

function latestProductSales(rows: DailyProductSale[], refunds: DailyProductRefund[]) {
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
  const completed = [...versions.values(), ...unkeyed].filter((row) => {
    const status = row.orderStatus?.trim().toUpperCase();
    return !status || ['2', 'COMPLETED', 'FINISHED'].includes(status);
  });
  const events = completed.filter(row => !row.isAllRefund);
  // Overlapping collection windows can repeat a refund or advance its status.
  const latest = new Map<string, DailyProductRefund>();
  for (const refund of refunds) {
    if (!refund.sourceRecordId || !refund.refundId || !refund.orderId || !refund.productName) continue;
    const key = JSON.stringify([refund.orderId, refund.refundId, refund.sourceRecordId, refund.productName]);
    const previous = latest.get(key);
    if (!previous || sourceTime(refund.capturedAt) > sourceTime(previous.capturedAt)) latest.set(key, refund);
  }
  const bySale = new Map<DailyProductSale, DailyProductRefund[]>();
  for (const refund of latest.values()) {
    if (refund.status !== '3' || !/^\d+(?:\.\d{1,2})?$/.test(refund.amount) || Number(refund.amount) <= 0 ||
        !(sourceTime(refund.paidAt) <= sourceTime(refund.initiatedAt) &&
          sourceTime(refund.initiatedAt) <= sourceTime(refund.refundedAt))) continue;
    const matches = completed.filter(row => row.orderId === refund.orderId && row.productName === refund.productName &&
      row.categoryName === refund.categoryName && sourceTime(row.occurredAt) === sourceTime(refund.paidAt));
    if (matches.length !== 1 || !matches[0].isAllRefund) continue;
    const sale = matches[0];
    bySale.set(sale, [...(bySale.get(sale) ?? []), refund]);
  }
  for (const [sale, payments] of bySale) {
    // Only reverse the old full-refund exclusion with complete cent-level evidence.
    const cents = payments.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0);
    if (cents !== Math.round(sale.amount * 100)) continue;
    events.push(sale);
    for (const refund of payments) events.push({
      occurredAt: refund.refundedAt, categoryName: sale.categoryName, externalCategoryId: sale.externalCategoryId, amount: -Number(refund.amount),
      sourceRecordId: 'refund:' + refund.refundId + ':' + refund.sourceRecordId, sourceHash: refund.sourceHash
    });
  }
  return events;
}

// Old morning snapshots lack category IDs. Only resolve names when every
// matching category at this store has the same exclusion setting.
export function dailyProductFilter(ids: string[], catalog: { externalCategoryId: string; name: string }[]) {
  const excluded = new Set(ids);
  const names = new Map<string, boolean | null>();
  for (const { name, externalCategoryId } of catalog) {
    const key = name.trim();
    const flag = excluded.has(externalCategoryId);
    names.set(key, names.has(key) && names.get(key) !== flag ? null : flag);
  }
  return (row: DailyProductSale) => row.externalCategoryId
    ? excluded.has(row.externalCategoryId)
    : names.get(row.categoryName?.trim() ?? '') ?? null;
}

type ProductFilter = ReturnType<typeof dailyProductFilter>;

export function dailyReportShiftFacts(shifts: Shift[], redemptions: Redemption[], sales: DailyProductSale[] | null, refunds: DailyProductRefund[] = [], filter?: ProductFilter) {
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
  for (const row of latestProductSales(sales ?? [], refunds)) assign(row, sourceTime(row.occurredAt), assignedSales, ambiguousProducts);
  for (const row of redemptions.filter(isSourceRedemption)) assign(row, row.operatedAt.getTime(), assignedRedemptions, ambiguousRedemptions);
  const productChecks: { label: string; expected: number; actual: number | null; reason: string }[] = [];
  const facts = groups.map((matched, index) => {
    const label = index === 0 ? '白班' : '晚班';
    const latestHandover = matched.reduce<Date | null>((latest, shift) =>
      !latest || shift.handedOverAt > latest ? shift.handedOverAt : latest, null);
    if (!latestHandover) return { label, amounts: Array<null>(7).fill(null), handedOverAt: null };
    const sum = (field: 'netFeeIncome' | 'rental' | 'productSales') => matched.reduce((total, shift) => total + Number(shift[field]), 0);
    const productAmounts = assignedSales[index];
    const productTotal = productAmounts.reduce((total, row) => total + row.amount, 0);
    const decisions = productAmounts.map(row => filter ? filter(row) : false);
    const unresolved = decisions.includes(null);
    const productCovered = !unresolved && sales !== null && !ambiguousProducts[index] && Math.abs(sum('productSales') - productTotal) < 0.011;
    if (!productCovered && Number.isFinite(sum('productSales'))) {
      productChecks.push({
        label, expected: roundMetric(sum('productSales')), actual: sales ? roundMetric(productTotal) : null,
        reason: unresolved ? '商品过滤分类无法确认' : !sales ? '商品明细尚未到齐' : ambiguousProducts[index] ? '班次时间重叠' : '明细与交班金额不符'
      });
    }
    const categories: Record<string, number> = Object.create(null);
    let snacks: number | null = null;
    let errands: number | null = null;
    let excludedCents = 0;
    for (const [i, row] of productAmounts.entries()) {
      if (decisions[i]) {
        excludedCents += Math.round(row.amount * 100);
        continue;
      }
      const category = row.categoryName ?? '未分类';
      if (category.includes('跑腿')) errands = (errands ?? 0) + row.amount;
      else if (category.includes('零食')) snacks = (snacks ?? 0) + row.amount;
      else categories[category] = (categories[category] ?? 0) + row.amount;
    }
    const { drinks, food } = classifyReportProductCategories(categories);
    const ota = assignedRedemptions[index];
    return {
      label, handedOverAt: latestHandover.toISOString(),
      productSales: Number.isFinite(sum('productSales')) && (!filter || productCovered)
        ? (Math.round(sum('productSales') * 100) - excludedCents) / 100 : null,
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
    shifts: facts, productChecks,
    hasAmbiguousSales: ambiguousProducts.some(Boolean) || ambiguousRedemptions.some(Boolean),
    productReferences: assignedSales.flat().map(({ sourceRecordId, sourceHash }) => ({
      recordId: sourceRecordId ?? null, hash: sourceHash ?? null
    }))
  };
}

// Shift names can be reversed in the source. Only re-label an unambiguous
// morning/evening pair in the report, never the employee or payroll mapping.
export function reportShift<T extends Pick<Shift, 'shiftStartedAt' | 'shiftEndedAt' | 'storeShift'>>(row: T) {
  const hour = (value: Date) => (value.getUTCHours() + 8) % 24;
  const morning = (h: number) => h >= 6 && h < 12;
  const start = hour(row.shiftStartedAt);
  const end = hour(row.shiftEndedAt);
  const duration = (+row.shiftEndedAt - +row.shiftStartedAt) / 3600000;
  const name = row.storeShift?.name ?? '';
  if (duration <= 0 || duration >= 24) return row;
  if (name === '白班' && start >= 18 && morning(end)) return { ...row, storeShift: { ...row.storeShift, name: '晚班' } };
  if (shiftNames[1].includes(name) && morning(start) && end >= 18) return { ...row, storeShift: { ...row.storeShift, name: '白班' } };
  return row;
}

export function dailyHandoverWindow<T extends Shift>(shifts: T[], date: string, dateAfter: string, cutoff: string) {
  const normalized = shifts.map(reportShift);
  function boundary(day: string) {
    const planned = new Date(`${day}T${cutoff}:00+08:00`);
    const morningStart = new Date(`${day}T06:00:00+08:00`);
    const morningEnd = new Date(`${day}T12:00:00+08:00`);
    const actual = normalized.filter((shift) => (shiftNames[1].includes(shift.storeShift?.name ?? '') ||
      (+shift.shiftEndedAt - +shift.shiftStartedAt >= 18 * 3600000 && shift.storeShift?.name === '白班')) &&
      shift.handedOverAt >= morningStart && shift.handedOverAt < morningEnd)
      .sort((a, b) => Math.abs(+a.handedOverAt - +planned) - Math.abs(+b.handedOverAt - +planned) ||
        +b.handedOverAt - +a.handedOverAt)[0]?.handedOverAt;
    return { value: actual ?? planned, actual: Boolean(actual) };
  }
  const start = boundary(date);
  const end = boundary(dateAfter);
  return {
    start, end,
    relabeled: normalized.some((row, index) => row !== shifts[index] && row.handedOverAt > start.value && row.handedOverAt <= end.value),
    shifts: normalized.filter(({ handedOverAt }) =>
      (start.actual ? handedOverAt > start.value : handedOverAt >= start.value) &&
      (end.actual ? handedOverAt <= end.value : handedOverAt < end.value)
    )
  };
}

export function dailyCalendarFacts(
  start: Date, end: Date, settled: Pick<Shift, 'netFeeIncome' | 'rental' | 'productSales'> | null,
  redemptions: Redemption[], sales: DailyProductSale[] | null, filter?: ProductFilter
) {
  const facts = dailyReportShiftFacts([{
    storeShift: { name: '白班' }, shiftStartedAt: start, shiftEndedAt: end, handedOverAt: end,
    netFeeIncome: settled?.netFeeIncome ?? 0, rental: settled?.rental ?? 0, productSales: settled?.productSales ?? NaN
  }], redemptions, sales, [], filter);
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
