import { Fault } from './duties.mjs';
import { cents } from './tiers.mjs';
import { goods } from './operations.mjs';

export function activePrice(p, now) {
  return p && !p.stopped && (!p.until || (p.at <= now && now < p.until))
    ? p
    : undefined;
}
export const catalog = (events, now = Date.now()) =>
  goods.map(([id, name, unit]) => {
    const versions = events.filter((e) => e.item === 'PRICE-' + id);
    return {
      id,
      name,
      unit,
      version: versions.at(-1)?.version ?? 0,
      active: !!activePrice(versions.at(-1)?.snapshot, now),
      history: versions.map((e) => e.snapshot).reverse()
    };
  });
export function priceChange(c, op) {
  const row = catalog(c.events).find((r) => 'PRICE-' + r.id === op.lineId);
  if (
    c.actor.role !== 'ADMIN' ||
    c.latest.CASHIER.fieldVersion < 5 ||
    !(
      op.type === 'PRICE' ||
      (c.latest.CASHIER.fieldVersion >= 6 && op.type === 'STOP_PRICE')
    ) ||
    !row ||
    op.unit !== row.unit
  )
    throw new Fault(403, '仅验收管理员可按商品原单位登记单价');
  if (op.version !== row.version)
    throw new Fault(409, '价格版本已变更，请刷新');
  if (typeof op.proof !== 'string' || !op.proof.trim() || op.proof.length > 200)
    throw new Fault(400, '须登记单价依据');
  const source = {};
  if (c.latest.CASHIER.fieldVersion >= 6) {
    if (op.type === 'STOP_PRICE') {
      const prev = activePrice(row.history[0], c.now);
      if (!prev) throw new Fault(409, '当前没有生效价目');
      return {
        ...prev,
        version: op.version + 1,
        stopped: true,
        at: c.now,
        until: c.now,
        by: c.actor.personId,
        proof: op.proof.trim(),
        label: '停用价目'
      };
    }
    if (
      !['采购入库单', '调拨单', '核定价表'].includes(op.origin) ||
      typeof op.document !== 'string' ||
      !/^[-A-Za-z0-9_]{3,40}$/.test(op.document)
    )
      throw new Fault(400, '请核实来源类型和凭单号');
    if (!Number.isInteger(op.days) || op.days < 1 || op.days > 365)
      throw new Fault(400, '有效天数须为 1 至 365');
    source.origin = op.origin;
    source.document = op.document.toUpperCase();
    source.until = c.now + 86400000 * op.days;
  }
  const price = cents(op.price);
  if (price <= 0 || price > 99999999)
    throw new Fault(400, '单价须大于零且不超过 999999.99 元');
  return {
    ...source,
    sku: row.id,
    unit: row.unit,
    price,
    version: op.version + 1,
    by: c.actor.personId,
    at: c.now,
    proof: op.proof.trim(),
    label: '登记单价'
  };
}
export function valueGap(g, price, now = Date.now()) {
  price = activePrice(price, now);
  const t = g.tier;
  if (g.unit === '元') {
    g.valuation = { cents: t.delta };
    return;
  }
  if (!price) {
    g.valuation = { pending: true };
    return;
  }
  if (
    price.unit !== g.unit ||
    price.sku !== g.source ||
    !Number.isSafeInteger(price.price) ||
    price.price <= 0
  )
    throw new Fault(409, '请核对商品、原单位与单价');
  const facts = [g.original, g.compared, g.reference ?? g.original];
  const amount = (Math.max(...facts) - Math.min(...facts)) * price.price;
  if (!Number.isSafeInteger(amount) || amount > 9999999999) {
    g.valuation = { pending: true, overflow: true };
    return;
  }
  g.valuation = { ...price, cents: t.delta * price.price };
  t.amount = amount;
  t.level = amount > t.second ? 3 : amount > t.first ? 2 : 1;
}
export function receiptValue(g) {
  const v = g.valuation;
  if (!v) return '';
  if (v.pending) return '待核单价，审批暂停';
  return (
    (v.price
      ? '价目 V' +
        v.version +
        ' · ' +
        (v.price / 100).toFixed(2) +
        ' 元/' +
        v.unit +
        ' · '
      : '') +
    '对账金额 ' +
    (v.cents / 100).toFixed(2) +
    ' 元'
  );
}
