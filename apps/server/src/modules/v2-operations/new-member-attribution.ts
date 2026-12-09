export type MemberAttributionDay = {
  businessDate: string;
  cohortStart: string;
  ruleVersion: string;
  sourceHash: string;
  candidateMembers: number;
  confirmedVisits: number;
  onlineNewMembers: number;
  unknownRechargeSource: number;
  unlinkedOnlineProducts: number;
  failedMembers: number;
  products: { platform: string; productId: string; label: string; count: number }[];
};

export type MemberAttribution = {
  contractVersion: '1.0';
  externalStoreId: string;
  start: string;
  end: string;
  coverageDays: string[];
  rows: MemberAttributionDay[];
};

const validCount = (value: number) => Number.isSafeInteger(value) && value >= 0;

export function validateMemberAttribution(source: MemberAttribution, store: string, start: string, end: string) {
  if (source.contractVersion !== '1.0' || source.externalStoreId !== store.trim().toUpperCase() ||
      source.start !== start || source.end !== end ||
      !Array.isArray(source.rows) || !Array.isArray(source.coverageDays))
    throw new Error('会员归因数据与请求范围不一致');
  const days = new Set<string>();
  for (const row of source.rows) {
    const totals = [row.candidateMembers, row.confirmedVisits, row.onlineNewMembers, row.unknownRechargeSource,
      row.unlinkedOnlineProducts, row.failedMembers];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.businessDate) || days.has(row.businessDate) ||
        row.businessDate < start || row.businessDate > end || !row.sourceHash ||
        !row.ruleVersion || !/^\d{4}-\d{2}-\d{2}$/.test(row.cohortStart) || row.cohortStart > row.businessDate ||
        !totals.every(validCount) || row.confirmedVisits + row.failedMembers > row.candidateMembers ||
        row.onlineNewMembers + row.unknownRechargeSource > row.confirmedVisits ||
        !Array.isArray(row.products) || row.products.some(({ platform, productId, label, count }) =>
          !platform || !productId || !label || !validCount(count)) ||
        row.products.reduce((sum, item) => sum + item.count, 0) + row.unlinkedOnlineProducts !== row.onlineNewMembers)
      throw new Error('会员归因数据不完整');
    days.add(row.businessDate);
  }
  if (source.coverageDays.length !== days.size || new Set(source.coverageDays).size !== days.size ||
      source.coverageDays.some((day) => !days.has(day)))
    throw new Error('会员归因覆盖日期不一致');
  return source.rows;
}

export function attributionProductKey(platform: string, productId: string) {
  return JSON.stringify([platform.trim().toUpperCase(), productId]);
}

export function rankNewMemberProducts(days: MemberAttributionDay[], start: string, end: string, excluded: Set<string>) {
  const expectedDays = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
  if (days.length !== expectedDays)
    return { rows: [], note: `新会员归因仅覆盖 ${days.length}/${expectedDays} 天` };
  const partial = days.some((day) => day.failedMembers || day.unknownRechargeSource || day.unlinkedOnlineProducts);
  const totals = new Map<string, { label: string; count: number }>();
  for (const day of days) {
    for (const product of day.products) {
      const key = attributionProductKey(product.platform, product.productId);
      if (!excluded.has(key)) {
        totals.set(key, { label: product.label, count: (totals.get(key)?.count ?? 0) + product.count });
      }
    }
  }
  return {
    rows: [...totals.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN')).slice(0, 3),
    note: partial ? '仅显示已核实商品，部分会员来源或首充商品待核实' : null
  };
}
