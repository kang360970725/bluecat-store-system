export type RechargeAmountBins = {
  contractVersion: '1.0';
  externalStoreId: string;
  start: string;
  end: string;
  scope: 'COUNTER';
  coverageDays: string[];
  missingDays: string[];
  unknownChannelDays: string[];
  rows: {
    businessDate: string;
    principalFen: number;
    transactionCount: number;
    sourceHash: string;
    ruleVersion: string;
  }[];
};

const amountFormat = new Intl.NumberFormat('zh-CN', {
  style: 'currency', currency: 'CNY', minimumFractionDigits: 2, maximumFractionDigits: 2
});

export function rankOfflineRecharge(
  source: RechargeAmountBins, period: { start: string; end: string }, externalStoreId: string
) {
  if (source.scope !== 'COUNTER' || source.externalStoreId !== externalStoreId.trim().toUpperCase() ||
      source.start !== period.start || source.end !== period.end ||
      !Array.isArray(source.coverageDays) || !Array.isArray(source.missingDays) ||
      !Array.isArray(source.unknownChannelDays) || !Array.isArray(source.rows))
    throw new Error('线下充值档位数据与请求范围不一致');

  const expected = new Set<string>();
  const dayMilliseconds = 86_400_000;
  const start = Date.parse(`${period.start}T00:00:00Z`);
  const end = Date.parse(`${period.end}T00:00:00Z`);
  for (let date = start; date <= end; date += dayMilliseconds)
    expected.add(new Date(date).toISOString().slice(0, 10));

  const covered = new Set(source.coverageDays);
  const missing = [...expected].filter((day) => !covered.has(day));
  const unknown = new Set(source.unknownChannelDays);
  if ([...covered].some((day) => !expected.has(day)) ||
      source.missingDays.length !== missing.length || missing.some((day) => !source.missingDays.includes(day)) ||
      [...unknown].some((day) => !covered.has(day)))
    throw new Error('线下充值档位覆盖日期不一致');

  const totals = new Map<number, number>();
  const seen = new Set<string>();
  const references = new Map<string, { businessDate: string; sourceHash: string; ruleVersion: string }>();
  for (const row of source.rows) {
    const { businessDate, principalFen, transactionCount, sourceHash, ruleVersion } = row;
    const key = `${businessDate}:${principalFen}`;
    const reference = references.get(businessDate);
    if (!covered.has(businessDate) || !Number.isSafeInteger(principalFen) || principalFen <= 0 ||
        !Number.isSafeInteger(transactionCount) || transactionCount <= 0 ||
        !sourceHash || !ruleVersion || seen.has(key) ||
        (reference && (reference.sourceHash !== sourceHash || reference.ruleVersion !== ruleVersion)))
      throw new Error('线下充值档位明细不一致');
    seen.add(key);
    references.set(businessDate, { businessDate, sourceHash, ruleVersion });
    const total = (totals.get(principalFen) ?? 0) + transactionCount;
    if (!Number.isSafeInteger(total)) throw new Error('线下充值档位笔数超出范围');
    totals.set(principalFen, total);
  }

  const notes: string[] = [];
  if (missing.length) notes.push(`充值档位已覆盖 ${covered.size}/${expected.size} 天，覆盖完整后显示完整周期榜单`);
  if (unknown.size) notes.push(`${unknown.size} 天存在待核实充值渠道`);
  const rows = notes.length ? [] : [...totals.entries()]
    .sort(([leftAmount, leftCount], [rightAmount, rightCount]) => rightCount - leftCount || leftAmount - rightAmount)
    .slice(0, 5)
    .map(([principalFen, count]) => ({ label: amountFormat.format(principalFen / 100), count }));
  return {
    rows,
    note: notes.length ? notes.join('；') : null,
    sourceSummary: {
      scope: source.scope, coverageDays: [...covered], missingDays: missing,
      unknownChannelDays: [...unknown], records: [...references.values()]
    }
  };
}
