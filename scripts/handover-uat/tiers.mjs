import { Fault } from './duties.mjs';

export const baseTier = {
  version: 0,
  first: 5000,
  second: 50000,
  audit: false,
  finance: false,
  link: false
};
export const tierPolicy = (events) =>
  events.filter((e) => e.item === 'TIERS').at(-1)?.snapshot.rule ?? baseTier;
export const cents = (raw, signed = false) => {
  if (
    typeof raw !== 'string' ||
    !(signed ? /^-?\d{1,8}(\.\d{1,2})?$/ : /^\d{1,8}(\.\d{1,2})?$/).test(raw)
  )
    throw new Fault(400, '金额须精确到分，请核对正负号和小数位');
  const [whole, fraction = ''] = raw.replace('-', '').split('.');
  return (
    (Number(whole) * 100 + Number(fraction.padEnd(2, '0'))) *
    (raw.startsWith('-') ? -1 : 1)
  );
};
export function classify(g, rule) {
  const { first, second, version } = rule;
  const cash = g.unit === '元';
  // Grade by the widest observed cash discrepancy. Never price goods from their quantity.
  const facts = [g.compared, g.original, g.reference ?? g.original];
  const amount = cash ? Math.max(...facts) - Math.min(...facts) : null;
  return {
    first,
    second,
    version,
    amount,
    level: !cash || amount > second ? 3 : amount > first ? 2 : 1,
    delta: g.compared - (cash ? g.original : (g.reference ?? g.original))
  };
}
export function newRules(op, current) {
  const first = cents(op.first),
    second = cents(op.second);
  if (first <= 0 || second <= first)
    throw new Fault(400, '两档金额须为正数且依次递增');
  if (!['audit', 'finance', 'link'].every((k) => typeof op[k] === 'boolean'))
    throw new Fault(400, '请分别确认复核、终审和关联权限');
  return {
    version: current.version + 1,
    first,
    second,
    audit: op.audit,
    finance: op.finance,
    link: op.link
  };
}
export const formatDelta = (g) =>
  (g.unit === '元' ? (g.tier.delta / 100).toFixed(2) : String(g.tier.delta)) +
  g.unit;
export const tierLabel = (g) =>
  g.valuation?.pending
    ? '待核单价 · 暂未分级'
    : ['', '一级 · 店长', '二级 · 店长 → 督导', '三级 · 店长 → 督导 → 财务'][
        g.tier.level
      ] +
      ' · ' +
      (g.tier.amount === null
        ? '商品未计价'
        : '分级金额 ' + (g.tier.amount / 100).toFixed(2) + '元') +
      ' · V' +
      g.tier.version;
