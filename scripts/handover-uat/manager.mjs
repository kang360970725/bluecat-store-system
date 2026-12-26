import { actorFor, Fault, verifyDuty, currentStore } from './duties.mjs';
import { hydrate } from './floor.mjs';
import { needsAttention } from './operations.mjs';
import {
  sheetStatus,
  pendingSignChecks,
  reminderStage
} from '../../packages/shared/src/handover.ts';

const stages = {
  URGENT: '立即处理',
  PREPARE: '准备交出',
  MISSING: '未按时交出',
  REMIND: '催接',
  ESCALATE: '升级协调',
  NONE: ''
};
function card(s, now, grants) {
  const required = s.lines.filter((l) => l.kind !== 'NOTICE');
  const count = (status) => required.filter((l) => l.status === status).length;
  // A simulated handoff time. This clock never changes attendance or sends messages.
  const changeAt = +s.createdAt + 15 * 60000;
  const exceptions = [];
  const warnings = [];
  for (const name of [s.outgoing, s.incoming]) {
    const d = grants.find((g) => g.personId === name);
    if (
      !d?.enabled ||
      !d.onDuty ||
      +d.validFrom > now ||
      (d.validUntil && +d.validUntil <= now)
    )
      warnings.push(name + ' 未到岗或授权失效');
    else if (!d.canHold) warnings.push(name + ' 无保管资格');
  }
  for (const l of s.lines) {
    const pending = l.coordination && !l.coordination.checkedAt;
    const open = needsAttention(l);
    if (!open && !pending) continue;
    const urgent =
      open &&
      !!(
        l.delivery === 'RETURN' ||
        l.outage ||
        l.stopped ||
        ['FAULT', 'SWAP'].includes(l.kind) ||
        l.location === '待查'
      );
    const overdue =
      (open && l.dueAt < now) || (pending && l.coordination.dueAt < now);
    const stage = urgent
      ? 'URGENT'
      : reminderStage(now, changeAt, changeAt, l.status, false);
    const reason = l.delivery
      ? {
          RETURN: '待吧员收回',
          OFFER: '已通知待实取',
          HAND: '递送待接班',
          ONWAY: '配送中'
        }[l.delivery]
      : l.status === 'DISPUTED'
        ? '已退回'
        : urgent
          ? '立即处理'
          : l.paused
            ? '暂停待核'
            : l.followUp
              ? '待复看'
              : l.sourceLineId && l.kind === 'ACTION'
                ? '差异待核'
                : l.status === 'SENT'
                  ? '待接收'
                  : l.status === 'DRAFT'
                    ? '待交出'
                    : '跟进中';
    if (
      !urgent &&
      !overdue &&
      !pending &&
      l.status === 'DRAFT' &&
      !l.followUp &&
      !l.paused &&
      !l.delivery &&
      !l.fromRound &&
      !l.gap
    )
      continue;
    exceptions.push({
      id: l.id,
      title: l.gap ? l.title.replace('差异待核', '差异') : l.title,
      owner: l.owner,
      holder: l.holder,
      reason: open ? (l.gap?.status ?? reason) : '管理待复查',
      urgent,
      overdue: !!overdue,
      dueAt: l.dueAt,
      next: l.reason || l.next,
      stage: stages[stage],
      target: l.target,
      coordination: pending ? l.coordination : undefined
    });
  }
  exceptions.sort(
    (x, y) =>
      Number(y.urgent) - Number(x.urgent) ||
      Number(y.overdue) - Number(x.overdue) ||
      x.dueAt - y.dueAt
  );
  return {
    post: s.post,
    shift: s.shiftNo,
    phase:
      s.control && s.control.status !== 'CLOSED' ? 'RECOVERY' : sheetStatus(s),
    incoming: s.incoming,
    outgoing: s.outgoing,
    missing: count('DRAFT'),
    waiting: count('SENT'),
    disputed: count('DISPUTED'),
    unfinished: required.filter(
      (l) => l.status === 'ACCEPTED' && needsAttention(l)
    ).length,
    unsigned: s.requiresSignature && !s.signedBy,
    checks: pendingSignChecks(s).length,
    reminder:
      stages[
        reminderStage(
          now,
          changeAt,
          changeAt,
          count('DRAFT')
            ? 'DRAFT'
            : count('SENT') || count('DISPUTED')
              ? 'SENT'
              : 'ACCEPTED',
          false
        )
      ],
    exceptions,
    warnings
  };
}
export async function oversight(db, roots, now = Date.now()) {
  return db.$transaction(
    async (tx) => {
      const cards = [];
      for (const [post, id] of Object.entries(roots)) {
        const actor = await verifyDuty(tx, actorFor('SUPERVISOR', post));
        let key = id;
        for (let depth = 0; depth <= 1000; depth++) {
          const row = await tx.round.findUniqueOrThrow({
            where: { id: key },
            include: { following: { select: { id: true } }, lines: true }
          });
          if (
            row.storeId !== currentStore() ||
            row.post !== post ||
            row.shiftNo !== depth
          )
            throw new Fault(403, '岗位或门店范围不符');
          if (!row.following) {
            cards.push(
              card(
                hydrate(row, actor),
                now,
                await tx.duty.findMany({
                  where: { post, storeId: currentStore() }
                })
              )
            );
            break;
          }
          key = row.following.id;
          if (depth === 1000) throw new Fault(409, '请核对交接链');
        }
      }
      const events = await tx.workEvent.findMany({
        where: { rootId: roots.FLOOR, item: { startsWith: 'D-' } },
        orderBy: { acceptedAt: 'desc' }
      });
      const delivery = events.map((e) => ({
        portion: e.item.slice(2),
        at: e.acceptedAt,
        by: e.personId,
        label: e.snapshot.label,
        detail: e.snapshot.detail,
        target: e.snapshot.target,
        holder: e.snapshot.holder
      }));
      return { now, cards, delivery };
    },
    { isolationLevel: 'RepeatableRead' }
  );
}
