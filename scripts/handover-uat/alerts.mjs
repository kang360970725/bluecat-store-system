import { defaults } from './policies.mjs';
import { Fault } from './duties.mjs';
export const lead = '值班经理',
  audit = '区域督导';
export function dueAlerts(rows, now) {
  const all = [];
  for (const row of rows.filter((r) => r.open)) {
    const policy = row.policy ?? defaults;
    const dueAt = row.nextDue ?? row.dueAt;
    if (!(now > dueAt)) continue;
    const add = (level, recipient) =>
      all.push({
        item: row.id,
        cycle: row.cycle,
        level,
        recipient,
        dueAt: new Date(dueAt)
      });
    if (
      [
        '待关联处理单',
        '待财务终审',
        '待财务回执',
        '待核单价',
        '异常回执',
        '待补正回执',
        '待解除错单'
      ].includes(row.status)
    )
      add('FINANCE', '验收财务');
    else if (['督导待核', '待督导审批', '调处待复核'].includes(row.status))
      add('SUPERVISOR', audit);
    else if (['待复查', '观察中', '待审批'].includes(row.status))
      add('LEAD', lead);
    else {
      add('DUE', row.owner);
      if (now >= dueAt + policy.lead * 60000) add('LEAD', lead);
    }
    if (
      !['督导待核', '待督导审批', '调处待复核'].includes(row.status) &&
      now >= dueAt + policy.audit * 60000
    )
      add('SUPERVISOR', audit);
  }
  return all;
}
export async function reconcile(tx, rootId, desired, now) {
  const existing = await tx.alert.findMany({
    where: { rootId, resolvedAt: null }
  });
  const same = (a, b) =>
    a.item === b.item &&
    a.cycle === b.cycle &&
    a.level === b.level &&
    a.recipient === b.recipient;
  const key = ({ item, cycle, level, recipient }) => ({
    rootId,
    item,
    cycle,
    level,
    recipient
  });
  for (const a of existing)
    if (!desired.some((x) => same(x, a)))
      await tx.alert.updateMany({
        where: { ...key(a), resolvedAt: null },
        data: { resolvedAt: new Date(now) }
      });
  const fresh = desired
    .filter((a) => !existing.some((x) => same(a, x)))
    .map((a) => ({ ...a, rootId, createdAt: new Date(now) }));
  if (fresh.length)
    await tx.alert.createMany({ data: fresh, skipDuplicates: true });
  return tx.alert.findMany({
    where: { rootId, resolvedAt: null },
    orderBy: { dueAt: 'asc' }
  });
}
export async function acknowledge(tx, rootId, personId, body) {
  const { item, cycle, level } = body ?? {};
  if (
    typeof item !== 'string' ||
    !Number.isSafeInteger(cycle) ||
    typeof level !== 'string'
  )
    throw new Fault(400, '无效提醒');
  const where = {
    rootId,
    item,
    cycle,
    level,
    recipient: personId,
    resolvedAt: null
  };
  const record = await tx.alert.findFirst({ where });
  if (!record) throw new Fault(409, '提醒已解除或收件人变化');
  if (!record.ackAt)
    await tx.alert.updateMany({
      where: { ...where, ackAt: null },
      data: { ackAt: new Date() }
    });
  return { acknowledged: true };
}
