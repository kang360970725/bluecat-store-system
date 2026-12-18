import { changeRate, metric, reportIncomeComposition, roundMetric, type OperationsMetric,
  type ReportIncomeCompositionRow } from './operations-dashboard.metrics';
import { createHash } from 'node:crypto';
import { rankReportRedemptions, isSourceRedemption, packageTime, type ReportRedemptionStatus } from './operations-report-rankings';
import { attributionProductKey, rankNewMemberProducts, type MemberAttributionDay } from './new-member-attribution';

type Product = { platform: string; externalProductId: string; name: string };
type Identity = Omit<Product, 'name'> & { productName: string };
export type OtaBucket = Identity & {
  packageType: 'NET_FEE' | 'PACKAGE_TIME';
  channel: string;
  count: number;
  amountCents: number;
};
export type OtaArchive = {
  signature: string;
  attribution?: { days: MemberAttributionDay[]; start: string; end: string };
  current: { products: OtaBucket[]; machineDays: number };
  previous: { products: OtaBucket[]; machineDays: number };
};

export function brushPolicy(products: Product[]) {
  const ids = new Set(products.filter(p => p.externalProductId).map(p => attributionProductKey(p.platform, p.externalProductId)));
  const names = new Set(products.filter(p => p.name.trim()).map(p => attributionProductKey(p.platform, p.name.trim())));
  const signature = createHash('sha256').update(JSON.stringify([[...ids].sort(), [...names].sort()])).digest('hex');
  const excludes = (p: Identity) => ids.has(attributionProductKey(p.platform, p.externalProductId)) ||
    names.has(attributionProductKey(p.platform, p.productName.trim()));
  const mark = <T extends Identity & ReportRedemptionStatus>(row: T) =>
    excludes(row) ? { ...row, product: { isBrush: true } } : row;
  const hasName = (label: string) => products.some(p => p.name.trim() === label.trim());
  return { signature, excludes, mark, hasName, empty: products.length === 0 };
}

export type BrushPolicy = ReturnType<typeof brushPolicy>;

export function memberRanking(days: MemberAttributionDay[], start: string, end: string, policy: BrushPolicy) {
  const excluded = new Set(days.flatMap(day => day.products.filter(p =>
    policy.excludes({ platform: p.platform, externalProductId: p.productId, productName: p.label })
  ).map(p => attributionProductKey(p.platform, p.productId))));
  return rankNewMemberProducts(days, start, end, excluded);
}

// Legacy snapshots predate Bridge product buckets. Use the original package totals
// as a reconciliation guard before replacing any published amount.
export function localBucket(row: Identity & ReportRedemptionStatus & { amount: unknown }): OtaBucket[] {
  if (!isSourceRedemption(row)) return [];
  const { platform, externalProductId, productName } = row;
  const channel = /美团|meituan/i.test(platform) ? 'MEITUAN' : /抖音|douyin/i.test(platform) ? 'DOUYIN'
    : /高德|amap/i.test(platform) ? 'AMAP' : 'OTHER';
  return [{ platform, externalProductId, productName, channel,
    packageType: packageTime.test(productName) ? 'PACKAGE_TIME' : 'NET_FEE',
    count: 1, amountCents: Math.round(Number(row.amount) * 100) }];
}

export function summarizeOta(rows: OtaBucket[], policy?: BrushPolicy) {
  const empty = () => ({ count: 0, amount: 0, channels: {} as Record<string, number> });
  const packages = { NET_FEE: empty(), PACKAGE_TIME: empty() };
  let onlineNewMembers = 0;
  for (const row of rows) {
    if (policy?.excludes(row)) continue;
    const group = packages[row.packageType];
    if (!group || !Number.isSafeInteger(row.count) || row.count < 1 || !Number.isSafeInteger(row.amountCents) ||
        !['MEITUAN', 'DOUYIN', 'AMAP', 'OTHER'].includes(row.channel)) throw new Error('团购商品汇总格式异常');
    group.count += row.count;
    group.amount += row.amountCents;
    group.channels[row.channel] = (group.channels[row.channel] ?? 0) + row.amountCents;
    if (row.productName.includes('新会员')) onlineNewMembers += row.count;
  }
  const total = (packages.NET_FEE.amount + packages.PACKAGE_TIME.amount) / 100;
  for (const group of Object.values(packages)) {
    group.amount /= 100;
    for (const channel of Object.keys(group.channels)) group.channels[channel] /= 100;
  }
  return { packages, total, onlineNewMembers };
}

export function filterReportSource<T extends {
  ota: ReturnType<typeof summarizeOta> & { byProduct?: OtaBucket[] };
  members: { onlineNew: number };
}>(source: T, policy: BrushPolicy) {
  const products = source.ota.byProduct;
  if (!products) {
    if (!policy.empty && (source.ota.total || Object.values(source.ota.packages).some(item => item.count)))
      throw new Error('缺少团购商品汇总，无法核对刷单标记');
    return source;
  }
  const raw = summarizeOta(products);
  for (const key of ['NET_FEE', 'PACKAGE_TIME'] as const) {
    if (raw.packages[key].count !== source.ota.packages[key].count ||
        Math.round(raw.packages[key].amount * 100) !== Math.round(source.ota.packages[key].amount * 100))
      throw new Error('团购商品汇总与来源不符');
  }
  const ota = summarizeOta(products, policy);
  return { ...source, ota, members: { ...source.members, onlineNew: ota.onlineNewMembers } };
}

type Side = 'current' | 'previous';
type Projection = {
  groups: { metrics: OperationsMetric[] }[];
  groupPurchase: { code: 'NET_FEE' | 'PACKAGE_TIME'; previousAmount: number | null; currentAmount: number | null;
    channels: Record<string, number>; percentage: number | null; changeRate: number | null }[];
  incomeComposition: ReportIncomeCompositionRow[];
  rankings?: { code: string; rows: { label: string; count: number }[]; note: string | null }[];
  otaReview?: boolean;
};
const cents = (value: number) => Math.round(value * 100);

// Work on a copy: manual notes, non-OTA metrics and the original snapshot remain frozen.
export function projectBrushReport(snapshot: Projection, policy: BrushPolicy, inputs: Pick<OtaArchive, Side | 'attribution'>, legacy: boolean) {
  const view = structuredClone(snapshot);
  const metrics = view.groups.flatMap(group => group.metrics);
  const byCode = new Map(metrics.map(row => [row.code, row]));
  const changed = new Set<string>();
  for (const side of ['previous', 'current'] as const) {
    const amount = side === 'previous' ? 'previousAmount' : 'currentAmount';
    const { products, machineDays } = inputs[side];
    const raw = summarizeOta(products);
    const kept = summarizeOta(products, policy);
    const matched = !legacy || view.groupPurchase.every(row =>
      row[amount] === null || cents(row[amount]) === cents(raw.packages[row.code].amount));
    if (view.groupPurchase.every(row => row[amount] === null)) continue;
    if (!matched) view.otaReview = true;
    const old = view.groupPurchase.reduce((sum, row) => sum + cents(row[amount] ?? 0), 0);
    const delta = (cents(kept.total) - old) / 100;
    const get = (code: string) => byCode.get(code)?.[side] ?? null;
    const set = (code: string, value: number | null) => {
      const item = byCode.get(code);
      if (!item || item[side] === null) return;
      item[side] = matched ? value : null;
      changed.add(code);
    };
    const divide = (n: number | null, d: number | null) => n !== null && d && d > 0 ? roundMetric(n / d) : null;
    // Legacy reports store only this period's machine count. Recover the prior
    // denominator from its published per-machine figure when available.
    const rate = get('REVENUE_PER_MACHINE_DAY');
    const days = legacy && rate && get('MAIN_REVENUE') ? Math.round(get('MAIN_REVENUE')! / rate) : machineDays;
    if (!matched || delta !== 0) {
      for (const code of ['NET_FEE_INCOME', 'MAIN_REVENUE', 'TOTAL_REVENUE'])
        set(code, roundMetric((get(code) ?? 0) + delta));
      set('NET_FEE_PER_MACHINE_DAY', divide(get('NET_FEE_INCOME'), days));
      set('REVENUE_PER_MACHINE_DAY', divide(get('MAIN_REVENUE'), days));
      set('SPEND_PER_VISITING_MEMBER', divide(get('MAIN_REVENUE'), get('VISITING_MEMBER_COUNT')));
    }
    set('NEW_ONLINE_MEMBER_COUNT', kept.onlineNewMembers);
    set('ONLINE_NEW_MEMBER_SHARE', divide(kept.onlineNewMembers, get('NEW_MEMBER_COUNT')));
    set('RECHARGE_CONSUMPTION_RATE', divide((get('NET_FEE_INCOME') ?? 0) - kept.packages.PACKAGE_TIME.amount,
      get('NET_FEE_CONSUMPTION')));
    for (const row of view.groupPurchase) {
      const pkg = kept.packages[row.code];
      row[amount] = matched ? pkg.amount : null;
      row.changeRate = changeRate(row.previousAmount, row.currentAmount);
      if (side === 'current') {
        row.channels = matched ? pkg.channels : {};
        const denominator = get('NET_FEE_INCOME');
        row.percentage = matched && denominator && denominator > 0 ? pkg.amount / denominator : null;
      }
    }
    if (side === 'current' && view.incomeComposition) {
      const original = new Map(view.incomeComposition.map(row => [row.code, row.amount]));
      const cash = original.get('CASH') ?? 0;
      const otaChannels: Record<string, number> = {};
      for (const pkg of Object.values(kept.packages))
        for (const [key, value] of Object.entries(pkg.channels)) otaChannels[key] = (otaChannels[key] ?? 0) + value;
      view.incomeComposition = reportIncomeComposition({
        subtotal: roundMetric((original.get('X_INCOME') ?? 0) + cash), cash, otaTotal: kept.total, otaChannels,
        incomeAvailable: original.get('X_INCOME') != null, otaAvailable: matched
      });
    }
  }
  for (const code of changed) {
    const item = byCode.get(code)!;
    Object.assign(item, metric(code, item.label, item.unit, item.previous, item.current, item.source));
  }
  if (view.rankings?.length) {
    const ranked = rankReportRedemptions(inputs.current.products.map(p => policy.mark({ ...p, status: '1' })));
    for (const ranking of view.rankings) {
      if (ranking.code === 'MEITUAN') ranking.rows = ranked.meituan;
      if (ranking.code === 'DOUYIN') ranking.rows = ranked.douyin;
      if (ranking.code === 'PACKAGE_TIME') ranking.rows = ranked.packages;
      if (ranking.code === 'NEW_MEMBER') {
        // Older member rankings have no platform or product key.
        const attribution = inputs.attribution;
        if (attribution) {
          ranking.rows = memberRanking(attribution.days, attribution.start, attribution.end, policy).rows;
        } else {
          const excluded = new Set(inputs.current.products.filter(policy.excludes).map(p => p.productName.trim()));
          ranking.rows = ranking.rows.filter(row => !policy.hasName(row.label) && !excluded.has(row.label.trim()));
        }
      }
    }
  }
  return view;
}
