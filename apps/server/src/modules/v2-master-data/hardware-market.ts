import type { HardwareType, HardwareMarketRow, MarketPoint } from '@bluecat/shared';
import { V2HardwareType } from '@bluecat/hardware-prisma';
import type { PrismaClient } from '@bluecat/hardware-prisma';

export const freshnessDays = 90;
export type QuoteSnapshot = {
  source: string; week: string; url: string; evidence: string; capturedAt: string; rule: string;
  rows: Array<Omit<MarketPoint, 'source' | 'url'> & { type: HardwareType; currency: string }>;
};
type Identity = { pricingModel?: string | null; type: HardwareType; model: string; specification?: string | null; brand?: string | null };
const day = 86400000;
export function monday(date: string) {
  const d = new Date(date + 'T00:00:00Z');
  return new Date(+d - ((d.getUTCDay() + 6) % 7) * day).toISOString().slice(0, 10);
}
function validDate(value: string) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
}
export function validateMarketFeed(data: {contractVersion: string; sources: string[]; rows: QuoteSnapshot[]}, today: string) {
  if (data?.contractVersion !== '1.0' || !Array.isArray(data.sources) || !Array.isArray(data.rows) ||
    data.sources.length > 40 || data.sources.some(s => !/^[a-z0-9-]{1,48}$/.test(s)) || data.rows.length > 600)
    throw new Error('硬件行情接口版本或结构异常');
  for (const s of data.rows) {
    if (!data.sources.includes(s.source) || !validDate(s.week) || monday(s.week) !== s.week || s.week > today ||
      !/^https:\/\//.test(s.url) || !/^[a-f0-9]{64}$/.test(s.evidence) || !['used-cny-v1','hardware-cny-v2'].includes(s.rule) ||
      !Number.isFinite(Date.parse(s.capturedAt)) || monday(s.capturedAt.slice(0, 10)) !== s.week ||
      !Array.isArray(s.rows) || !s.rows.length || s.rows.length > 5000 ||
      s.rows.some(r => !Object.values(V2HardwareType).includes(r.type) || typeof r.model !== 'string' || !r.model.trim() ||
        r.model.length > 120 || !validDate(r.observedOn) || r.observedOn > today || r.observedOn > s.capturedAt.slice(0,10) ||
        r.currency !== 'CNY' || !Number.isFinite(r.amount) || r.amount <= 0 || r.amount >= 1000000 ||
        !['BUYBACK', 'ASKING_MEDIAN', 'REFERENCE', 'NEW'].includes(r.kind))) throw new Error('硬件行情快照不完整');
  }
  return data;
}

export function identity(item: Identity) {
  if (item.pricingModel) return identity({ type: item.type, model: item.pricingModel });
  const compact = item.model.normalize('NFKC').toUpperCase().replace(/[\s-]/g, '');
  let model = compact;
  let needsSpec = false;
  if (item.type === 'CPU') {
    const name = compact.replace(/^(INTEL|AMD)/, '').replace(/^CORE/, '');
    const intel = name.match(/^(?:I[3579])?(\d{4,5}(?:KF|K|F|T|KS)?)$/);
    const amd = name.match(/^(?:RYZEN[3579]|R[3579])?(\d{4}(?:X3D|X|G|XT))$/);
    if (intel && !/^AMD/.test(compact)) model = 'INTEL ' + intel[1];
    else if (amd) model = 'AMD ' + amd[1];
  } else if (item.type === 'GPU') {
    const match = compact.replace(/^(NVIDIA)?(GEFORCE)?/, '').match(/^(?:RTX)?([2345]0[5-9]0)(TI)?(SUPER|S)?(?:\/?(\d{1,2})GB?)?$/);
    if (match) {
      const chip = match[1] + (match[2] ?? '') + (match[3] ? 'SUPER' : '');
      const specs = item.specification?.toUpperCase().match(/\b(\d{1,2})\s*GB?\b/);
      const memory = match[4] ?? specs?.[1];
      const fixed: Record<string,string> = { '4060':'8', '5060':'8', '5070':'12', '5080':'16', '4070':'12', '4070SUPER':'12', '4080SUPER':'16', '3070':'8', '3090':'24' };
      needsSpec = !memory && !fixed[chip] || !!(memory && fixed[chip] && memory !== fixed[chip]) ||
        !!(match[4] && specs && match[4] !== specs[1]);
      model = 'RTX ' + chip + (needsSpec ? ' · 显存待核' : ' ' + (memory ?? fixed[chip]) + 'GB');
    }
  } else {
    model = [item.brand, item.model, item.specification].filter(Boolean).join(' ').normalize('NFKC').toUpperCase().replace(/\s+/g, ' ').trim();
  }
  let missing = needsSpec ? '需确认显存容量' : '';
  if (/^(未知|其他|未登记|不详|无|待定|待确认|其他型号|N\/A|-*)$/.test(compact)) missing = '缺少具体型号';
  else if (item.type === 'POWER_SUPPLY' && /^.{0,8}\d{3,4}W$/.test(compact)) missing = '需补充电源系列、型号';
  else if (item.type === 'COOLER' && /^(水冷|风冷|散热器)$/.test(compact)) missing = '缺少品牌和型号';
  else if (item.type === 'MONITOR' && !/[A-Z]{1,}\d{2,}/.test(compact)) missing = '需确认显示器完整型号';
  else if (['MOUSE','KEYBOARD','HEADSET','MONITOR_ARM','MEMORY','MOTHERBOARD'].includes(item.type) && !/\d/.test(compact)) missing = '需确认具体型号';
  return { key: item.type + ':' + model, model, needsSpec, missing };
}

function median(prices: number[]) {
  if (!prices.length) return null;
  prices.sort((a, b) => a - b);
  const i = Math.floor(prices.length / 2);
  return Math.round((prices[i] + prices[Math.floor((prices.length - 1) / 2)]) * 50) / 100;
}

export async function marketIndex(db: PrismaClient, asOf: string) {
  const since = new Date(Date.parse(asOf) - 97 * day).toISOString().slice(0,10);
  const snapshots = await db.v2HardwareQuoteSnapshot.findMany({
    where: { week: { lte: monday(asOf), gte: since } }, orderBy: [{ week: 'desc' }, { revision: 'desc' }]
  });
  const latest = new Map<string, Map<string, MarketPoint>>();
  const selected = new Set<string>();
  for (const record of snapshots) {
    const key = record.week + ':' + record.source;
    if (record.revision === 'legacy' && snapshots.some(r => r.week === record.week && r.source === record.source && r.revision !== 'legacy')) continue;
    if (selected.has(key)) continue;
    selected.add(key);
    const s = record.payload as unknown as QuoteSnapshot;
    for (const row of s.rows) {
      const { key, needsSpec } = identity(row);
      if (needsSpec || row.observedOn > asOf) continue;
      const points = latest.get(key) ?? new Map<string, MarketPoint>();
      latest.set(key, points);
      const channel = s.source + ':' + row.kind;
      const old = points.get(channel);
      if (!old || old.observedOn < row.observedOn)
        points.set(channel, { ...row, source: s.source, url: s.url });
    }
  }
  return {
    sources: [...new Set(snapshots.filter(s => s.week === monday(asOf)).map(s => s.source))],
    price(item: Identity): HardwareMarketRow {
      const { key, model, needsSpec, missing } = identity(item);
      const points = Array.from(latest.get(key)?.values() ?? []);
      const current = points.filter(p => Date.parse(asOf) - Date.parse(p.observedOn) <= freshnessDays * day);
      return { type: item.type, model, aliases: [item.model], quantity: 1, needsSpec, missing: points.length ? '' : missing, points,
        retail: median(current.filter(p => p.kind === 'NEW').map(p => p.amount)),
        reference: median(current.filter(p => p.kind === 'REFERENCE' || p.kind === 'ASKING_MEDIAN').map(p => p.amount)),
        buyback: median(current.filter(p => p.kind === 'BUYBACK').map(p => p.amount)) };
    }
  };
}
