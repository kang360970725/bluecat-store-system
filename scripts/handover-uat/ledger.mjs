import { tierLabel } from './tiers.mjs';
import { Fault, currentStore } from './duties.mjs';
import { checks } from './inspections.mjs';
import { activePolicy, retention } from './policies.mjs';
const statuses = {
  OPEN: '待指派',
  ASSIGNED: '待实接',
  REVIEW: '督导待核',
  RETURNED: '退回补证',
  CLOSED: '已复核'
};
const post = { CASHIER: '收银', BAR: '吧员', FLOOR: '外场' };

export async function gapReminders(tx, c) {
  const round = c.latest.CASHIER;
  const lines = await tx.line.findMany({
    where: { roundId: round.id, kind: 'ACTION' }
  });
  return lines
    .filter((l) => l.details.gap && !l.details.completedAt)
    .map((l) => ({
      id: 'G-' + l.id,
      cycle: round.shiftNo * 1000000 + l.version,
      owner: l.owner,
      open: true,
      status: l.details.gap.status,
      dueAt: l.details.dueAt,
      policy: l.details.gap.policy
    }));
}
async function gapCases(tx, c, audit) {
  const seen = new Map();
  let r = c.latest.CASHIER;
  while (r) {
    if (r.post !== 'CASHIER' || r.storeId !== currentStore())
      throw new Fault(403, '收银轮次范围错误');
    for (const l of await tx.line.findMany({
      where: { roundId: r.id, kind: { in: ['ACTION', 'NOTICE'] } }
    })) {
      const g = l.details.gap;
      if (!g || seen.has(l.id)) continue;
      const trail = g.trail.map((t) => ({
        by: t.by,
        at: t.at,
        label: '第 ' + (t.shift + 1) + ' 轮 · ' + t.label,
        detail: audit ? '' : t.detail
      }));
      seen.set(l.id, {
        id: 'G-' + l.id,
        kind: '钱物差异',
        title:
          '第 ' +
          (g.shift + 1) +
          ' 轮 · ' +
          l.details.title.replace('待核', ''),
        status: g.status,
        owner: l.owner,
        shift: r.shiftNo,
        open: !l.details.completedAt,
        trail,
        due: l.details.dueAt,
        rule: g.policy?.revision ?? 0,
        original: g.firstDue,
        delta: audit ? '' : l.details.next,
        tier: g.tier
          ? audit
            ? g.valuation?.pending
              ? '待核单价'
              : '等级 ' + g.tier.level
            : tierLabel(g)
          : undefined,
        form: audit ? undefined : g.form,
        receipt: audit ? undefined : g.receipt,
        ref: audit ? '' : g.sourceRef
      });
    }
    if (!r.previousId) break;
    r = await tx.round.findUniqueOrThrow({ where: { id: r.previousId } });
  }
  return [...seen.values()];
}
export async function register(tx, c, audit) {
  const rows = checks(c);
  if (!audit) {
    const evidence = retention(rows, c.events, c.now);
    const photos = await tx.evidence.findMany({
      where: { rootId: c.rootId },
      select: { id: true, capturedAt: true, digest: true }
    });
    const index = new Map(photos.map((p) => [p.id, p]));
    for (const p of evidence) {
      const original = index.get(p.id);
      p.intact =
        p.state !== '已销毁' && !!original && original.digest === p.digest;
      if (original) p.at = +original.capturedAt;
      index.delete(p.id);
    }
    return {
      policy: activePolicy(c.events),
      history: c.events
        .filter((e) => e.item === 'RULES')
        .map((e) => ({ by: e.personId, at: +e.acceptedAt, ...e.snapshot }))
        .reverse(),
      evidence,
      unbound: index.size,
      enabled: c.latest.FLOOR.fieldVersion >= 3,
      now: c.now,
      entries: await gapCases(tx, c, false)
    };
  }
  const alerts = await tx.alert.findMany({
    where: { rootId: c.rootId },
    orderBy: { createdAt: 'asc' }
  });
  const entries = await gapCases(tx, c, true);
  for (const r of rows) {
    const referred =
      r.auditor ||
      r.status === '督导待核' ||
      alerts.some((a) => a.item === r.id && a.recipient === c.actor.personId);
    // Before escalation show the anomaly, but reserve proof and photos for review.
    if (
      !referred &&
      (c.latest.FLOOR.fieldVersion < 5 ||
        (!r.open && !c.events.some((e) => e.item === 'X-' + r.id)))
    )
      continue;
    entries.push({
      id: r.id,
      kind: '巡检整改',
      title: r.day + ' · ' + r.code + ' ' + r.title,
      open: r.open,
      status: r.status,
      owner: r.owner,
      rule: r.policy?.revision ?? 0,
      due: r.nextDue ?? r.dueAt,
      original: r.dueAt,
      trail: r.trail.map((t) => ({
        at: t.time,
        by: t.person,
        label: t.label,
        detail: referred ? t.proof : '',
        imageId:
          r.auditor ||
          r.status === '督导待核' ||
          alerts.some(
            (a) =>
              a.item === r.id &&
              a.recipient === c.actor.personId &&
              !a.resolvedAt
          )
            ? t.imageId
            : undefined
      }))
    });
  }
  const cases = new Map();
  for (const e of c.events.filter((e) => e.item.startsWith('T-'))) {
    const [, job, index] = e.item.split('-');
    const s = e.snapshot;
    if (!cases.has(e.item) || ['T_OUT', 'T_IN'].includes(e.operation.type)) {
      const entry = {
        id: e.item,
        caseNo: e.version,
        kind: '管理接管',
        title:
          post[job] +
          ' · 第 ' +
          (Number(index) + 1) +
          ' 轮 · ' +
          (e.operation.reason ?? '接管'),
        trail: [],
        original: s.dueAt,
        rule: s.rule ?? 0
      };
      cases.set(e.item, entry);
      entries.push(entry);
    }
    const row = cases.get(e.item);
    row.trail.push({
      by: e.personId,
      at: +e.acceptedAt,
      label: s.label,
      detail: s.detail
    });
    Object.assign(row, {
      owner: s.candidate ?? s.original ?? e.personId,
      due: s.dueAt,
      open: s.status !== 'CLOSED',
      status: statuses[s.status]
    });
  }
  const archives = new Map();
  for (const e of c.events.filter((e) => e.item.startsWith('KEEP-'))) {
    if (!archives.has(e.item) && e.operation.type !== 'ARCHIVE') continue;
    if (!archives.has(e.item)) {
      const source = c.events.find(
        (x) => x.snapshot.imageId === e.item.slice(5)
      );
      const record = {
        id: e.item,
        kind: '证据归档',
        title: source
          ? source.snapshot.day + ' · ' + source.item
          : '未绑定暂存',
        owner: e.personId,
        rule: source?.snapshot.policy?.revision ?? 0,
        trail: []
      };
      archives.set(e.item, record);
      entries.push(record);
    }
    const record = archives.get(e.item);
    record.trail.push({
      at: +e.acceptedAt,
      by: e.personId,
      label: e.snapshot.label,
      detail: e.snapshot.detail
    });
    record.status = e.snapshot.disposition ?? '已延期';
    record.open = ['待复核', '退回', '销毁待复核'].includes(record.status);
  }
  for (const e of entries) {
    e.trackId = 'X-' + e.id + (e.caseNo ? '-' + e.caseNo : '');
    const log = c.events.filter((x) => x.item === e.trackId);
    e.follow = log.map((x) => ({
      by: x.personId,
      at: +x.acceptedAt,
      ...x.snapshot
    }));
    e.version = log.at(-1)?.version ?? 0;
    e.escalated = !!log.at(-1)?.snapshot.escalated;
    e.tracking = log.length > 0 && log.at(-1).operation.type !== 'RESOLVE';
    e.alerts = alerts
      .filter(
        (a) =>
          a.item === e.trackId ||
          (a.item === e.id &&
            (e.kind !== '管理接管' ||
              (+a.createdAt >= e.trail[0].at &&
                (e.open || +a.createdAt <= e.trail.at(-1).at))))
      )
      .map((a) => ({
        recipient: a.recipient,
        at: +a.createdAt,
        ack: a.ackAt ? +a.ackAt : null,
        closed: a.resolvedAt ? +a.resolvedAt : null
      }));
  }
  return {
    trackingEnabled: c.latest.FLOOR.fieldVersion >= 4,
    entries: entries.sort((a, b) => b.trail.at(-1).at - a.trail.at(-1).at),
    now: c.now
  };
}
