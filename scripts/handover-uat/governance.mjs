import { randomUUID } from 'node:crypto';
import { Fault, storeId, currentStore } from './duties.mjs';
import { requiredText } from './finance.mjs';

export const managed = (c) => c.latest.FLOOR.fieldVersion >= 6;
export function grantFor(c) {
  const log = c.events.filter((e) => e.item === 'REGION');
  const latest = log.at(-1);
  const level = latest
    ? latest.snapshot.level
    : !managed(c) || currentStore() === storeId
      ? 'REVIEW'
      : 'NONE';
  const until = latest?.snapshot.until;
  return {
    level,
    active: until && until <= c.now ? 'NONE' : level,
    until,
    version: latest?.version ?? 0,
    history: log
      .map((e) => ({ by: e.personId, at: +e.acceptedAt, ...e.snapshot }))
      .reverse()
  };
}
export function checkGrant(c, access) {
  const level = grantFor(c).active;
  if (
    !['VIEW', 'TRACK', 'REVIEW'].includes(level) ||
    ['VIEW', 'TRACK', 'REVIEW'].indexOf(level) <
      ['VIEW', 'TRACK', 'REVIEW'].indexOf(access)
  )
    throw new Fault(403, '本店督导授权不足或已到期，请由本店管理员核对');
}
export function changeGrant(c, op) {
  if (!managed(c) || c.actor.role !== 'ADMIN' || op.type !== 'GRANT')
    throw new Fault(403, '仅本组管理员可设置分店授权');
  if (op.version !== grantFor(c).version)
    throw new Fault(409, '分店授权已变化，请刷新');
  if (
    !['NONE', 'VIEW', 'TRACK', 'REVIEW'].includes(op.level) ||
    !Number.isInteger(op.days) ||
    op.days < 1 ||
    op.days > 365
  )
    throw new Fault(400, '请选择权限及 1 至 365 天有效期');
  return {
    label: '更新督导授权',
    level: op.level,
    until: op.level === 'NONE' ? null : c.now + op.days * 86400000,
    detail: requiredText(op.proof)
  };
}
export function escalations(c) {
  const latest = new Map();
  for (const e of c.events) if (e.item.startsWith('X-')) latest.set(e.item, e);
  return [...latest.values()].filter((e) => e.snapshot.escalated);
}
export function escalateAlerts(c) {
  return escalations(c).map((e) => ({
    item: e.item,
    cycle: e.version,
    level: 'ESCALATED',
    recipient: '本机验收管理员',
    dueAt: new Date(e.snapshot.due)
  }));
}
// Caller serializes against all three shift chains. Advancing the same track once
// prevents a second scanner or an outdated review from replacing the escalation.
export async function escalateOverdue(tx, c) {
  if (!managed(c)) return;
  const latest = new Map();
  for (const e of c.events) if (e.item.startsWith('X-')) latest.set(e.item, e);
  for (const e of latest.values()) {
    const prev = e.snapshot;
    if (!prev.due || prev.due >= c.now || prev.escalated) continue;
    const entry = await tx.workEvent.create({
      data: {
        rootId: c.rootId,
        personId: '验收提醒服务',
        operationId: 'w-' + randomUUID(),
        item: e.item,
        scope: 'system',
        version: e.version + 1,
        acceptedAt: new Date(c.now),
        operation: {
          lineId: e.item,
          version: e.version,
          type: 'AUTO_ESCALATE'
        },
        snapshot: {
          escalated: true,
          label: '超期自动升级',
          owner: prev.owner ?? '待核',
          detail: '原回查期限已过，等待管理员响应',
          due: prev.due
        }
      }
    });
    c.events.push(entry);
  }
}
