import { Fault } from './duties.mjs';
export const defaults = {
  revision: 0,
  lead: 10,
  audit: 30,
  review: 15,
  final: 30,
  days: 90
};
export const activePolicy = (events) =>
  events.filter((e) => e.item === 'RULES').at(-1)?.snapshot.policy ?? defaults;
export const dayMs = 86400000;
export function retention(rows, events, now) {
  const photos = new Map();
  for (const row of rows) {
    for (const e of events.filter(
      (e) => e.item === row.id && e.snapshot.imageId
    )) {
      const s = e.snapshot,
        id = s.imageId;
      let p = photos.get(id);
      if (!p) {
        p = {
          id,
          by: e.personId,
          at: +e.acceptedAt,
          origin: e.item,
          digest: s.imageDigest,
          until: 0,
          open: false,
          refs: [],
          changes: []
        };
        photos.set(id, p);
      }
      if (!s.reusedFrom) p.origin = e.item;
      p.open ||= row.open;
      p.until = Math.max(
        p.until,
        Math.max(+e.acceptedAt, row.closedAt ?? 0) +
          (s.policy ?? defaults).days * dayMs
      );
      p.refs.push({
        id: e.item,
        label:
          row.day +
          ' · ' +
          row.name +
          ' ' +
          row.code +
          ' ' +
          row.title +
          ' · ' +
          s.label,
        at: +e.acceptedAt
      });
    }
  }
  for (const p of photos.values()) {
    const actions = events.filter((e) => e.item === 'KEEP-' + p.id);
    p.version = actions.at(-1)?.version ?? 0;
    p.changes = actions.map((e) => ({
      at: +e.acceptedAt,
      by: e.personId,
      label: e.snapshot.label,
      detail: e.snapshot.detail
    }));
    for (const action of actions.filter((e) => e.operation.type === 'EXTEND'))
      p.until =
        Math.max(p.until, +action.acceptedAt) + action.operation.days * dayMs;
    p.state = p.open ? '未结保护' : now >= p.until ? '到期封存' : '留存中';
    p.disposition = actions.at(-1)?.snapshot.disposition;
    if (p.disposition && p.disposition !== '退回' && !p.open)
      p.state = p.disposition;
  }
  return [...photos.values()].sort((a, b) => b.at - a.at);
}
export function policyChange(c, op, rows) {
  if (c.actor.role !== 'SUPERVISOR' || c.latest.FLOOR.fieldVersion < 3)
    throw new Fault(403, '仅限新版店长控制台');
  const previous = activePolicy(c.events);
  const define = op.lineId === 'RULES';
  const keys = define ? ['lead', 'audit', 'review', 'final', 'days'] : ['days'];
  if (
    op.type !== (define ? 'SET_RULES' : 'EXTEND') ||
    typeof op.reason !== 'string' ||
    !op.reason.trim() ||
    op.reason.length > 200 ||
    Object.keys(op).some(
      (k) => !['lineId', 'type', 'version', 'reason', ...keys].includes(k)
    ) ||
    keys.some(
      (k) =>
        !Number.isSafeInteger(op[k]) ||
        op[k] < 1 ||
        op[k] > (k === 'days' ? 3650 : 1440)
    )
  )
    throw new Fault(
      400,
      '请填写变更依据，分钟须为 1–1440，天数为 1–3650 的整数'
    );
  if (define) {
    if (previous.revision !== op.version)
      throw new Fault(409, '已有人更新规则，请刷新后重试');
    if (op.lead >= op.audit) throw new Fault(400, '督导升级须晚于店长升级');
    return {
      label: '更新规则',
      policy: {
        revision: op.version + 1,
        ...Object.fromEntries(keys.map((k) => [k, op[k]]))
      },
      detail: op.reason
    };
  }
  const p = retention(rows, c.events, c.now).find(
    (p) => 'KEEP-' + p.id === op.lineId
  );
  if (p?.disposition && p.disposition !== '退回')
    throw new Fault(409, '待处置或已归档，不能直接延期');
  if (!p || p.version !== op.version)
    throw new Fault(409, '请刷新核对照片与延长记录');
  return {
    label: '延长留存',
    until: Math.max(c.now, p.until) + op.days * dayMs,
    detail: op.days + ' 天 · ' + op.reason
  };
}
