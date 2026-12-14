export type ReportRedemptionStatus = {
  status: string | null;
  productName: string;
  product?: { isBrush: boolean } | null;
};

type Redemption = ReportRedemptionStatus & {
  externalProductId: string;
  platform: string;
};

type RankedProduct = { label: string; count: number };

const validStatuses = new Set(['', '1', 'VERIFIED', 'USED', 'SUCCESS']);
const packageTime = /包时|通宵|畅玩|小时|早场|早鸟|次数卡/;

function isSourceRedemption(row: ReportRedemptionStatus) {
  return validStatuses.has((row.status ?? '').trim().toUpperCase()) && !/刷单|测试/.test(row.productName);
}

export function isReportRedemption(row: ReportRedemptionStatus) {
  return !row.product?.isBrush && isSourceRedemption(row);
}

export function rankReportRedemptions(rows: Redemption[]) {
  const meituan = new Map<string, RankedProduct>();
  const douyin = new Map<string, RankedProduct>();
  const packages = new Map<string, RankedProduct>();
  let count = 0;
  let sourceCount = 0;

  for (const row of rows) {
    if (!isSourceRedemption(row)) continue;
    sourceCount++;
    if (row.product?.isBrush) continue;
    count++;
    const label = row.productName.trim() || '未命名团购';
    const platform = /美团|meituan/i.test(row.platform)
      ? 'MEITUAN'
      : /抖音|douyin/i.test(row.platform) ? 'DOUYIN' : row.platform.trim().toUpperCase();
    const identity = JSON.stringify([platform, row.externalProductId || label]);
    if (platform === 'MEITUAN') increment(meituan, identity, label);
    if (platform === 'DOUYIN') increment(douyin, identity, label);
    if (packageTime.test(label)) increment(packages, identity, label);
  }

  return { count, sourceCount, meituan: top(meituan, 5), douyin: top(douyin, 5), packages: top(packages, 3) };
}

function increment(group: Map<string, RankedProduct>, identity: string, label: string) {
  group.set(identity, { label, count: (group.get(identity)?.count ?? 0) + 1 });
}

function top(group: Map<string, RankedProduct>, limit: number) {
  return [...group.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN')).slice(0, limit);
}
