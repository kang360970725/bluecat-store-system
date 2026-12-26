import { createHash } from 'node:crypto';
import { Fault } from './duties.mjs';
import { register } from './ledger.mjs';
import { checks } from './inspections.mjs';
import { retention, dayMs } from './policies.mjs';
import { requiredText } from './finance.mjs';
const reject = () => {
  throw new Fault(409, '当前权限、期限或状态不允许此操作，请刷新核对');
};
export async function disposalRows(tx, c) {
  const photos = retention(checks(c), c.events, c.now);
  const ids = new Set(
    c.events.filter((e) => e.snapshot.imageId).map((e) => e.snapshot.imageId)
  );
  const records = await tx.evidence.findMany({
    where: { rootId: c.rootId },
    select: {
      id: true,
      capturedAt: true,
      actor: true,
      item: true,
      digest: true
    }
  });
  for (const r of records) {
    if (ids.has(r.id) || +r.capturedAt + 1800000 >= c.now) continue;
    const log = c.events.filter((e) => e.item === 'KEEP-' + r.id);
    photos.push({
      id: r.id,
      by: r.actor,
      at: +r.capturedAt,
      until: +r.capturedAt + 1800000,
      refs: [],
      origin: r.item,
      digest: r.digest,
      version: log.at(-1)?.version ?? 0,
      disposition: log.at(-1)?.snapshot.disposition,
      state: '暂存超时',
      changes: log.map((e) => ({
        at: +e.acceptedAt,
        by: e.personId,
        label: e.snapshot.label,
        detail: e.snapshot.detail
      }))
    });
  }
  return photos
    .filter((p) => !p.open && p.until <= c.now + 7 * dayMs)
    .map((p) => ({
      id: 'KEEP-' + p.id,
      audit: c.events.find(
        (e) =>
          e.item === 'KEEP-' + p.id && e.operation.type === 'DESTROY_EXECUTE'
      )?.snapshot.audit,
      references: p.refs.map((r) => r.id),
      digest: p.digest,
      hold: ['KEEP-' + p.id, ...p.refs.map((r) => r.id)].some(
        (id) =>
          !!c.events.filter((e) => e.item === 'X-' + id).at(-1)?.snapshot.due
      ),
      by: p.by,
      version: p.version,
      at: p.at,
      until: p.until,
      title:
        p.refs.map((r) => r.label).join(' / ') || '未绑定暂存 · ' + p.origin,
      status: p.disposition ?? (p.until > c.now ? '七日内到期' : p.state),
      history: p.changes
    }));
}
export async function archive(tx, c, op, operationId) {
  const row = (await disposalRows(tx, c)).find((p) => p.id === op.lineId);
  if (!row || row.version !== op.version || row.until > c.now) reject();
  if (op.type?.startsWith?.('DESTROY_')) {
    if (
      c.latest.FLOOR.fieldVersion < 5 ||
      (row.hold && op.type !== 'DESTROY_REJECT')
    )
      reject();
    const detail = requiredText(op.proof);
    if (op.type === 'DESTROY_EXECUTE') {
      if (
        c.latest.FLOOR.fieldVersion < 6 ||
        c.actor.role !== 'ADMIN' ||
        row.status !== '已批准待销毁'
      )
        reject();
      const id = row.id.slice(5);
      const approval = c.events.filter((e) => e.item === row.id).at(-1);
      if (
        approval?.operation.type !== 'DESTROY_APPROVE' ||
        approval.personId === c.actor.personId ||
        row.history.some((h) => h.by === c.actor.personId)
      )
        reject();
      if (op.confirm !== id.slice(-8))
        throw new Fault(400, '请输入证据编号末八位确认');
      const bindings = c.events.filter((e) => e.snapshot.imageId === id);
      if (
        bindings.length !== row.references.length ||
        bindings.some(
          (e) =>
            !row.references.includes(e.item) ||
            e.snapshot.imageDigest !== row.digest
        )
      )
        reject();
      const where = { rootId: c.rootId, id };
      const original = await tx.evidence.findFirst({ where });
      const payload = await tx.evidencePayload.findFirst({ where });
      if (
        !original ||
        original.image.length ||
        !payload?.image?.length ||
        row.digest !== original.digest ||
        createHash('sha256').update(payload.image).digest('hex') !==
          original.digest
      )
        throw new Fault(409, '原件缺失或摘要异常，已暂停销毁');
      const audit = {
        id,
        rootId: c.rootId,
        storeId: c.actor.storeId,
        digest: original.digest,
        bytes: payload.image.length,
        references: row.references,
        approval: approval.operationId,
        approvedBy: approval.personId,
        approvedAt: +approval.acceptedAt,
        executor: c.actor.personId,
        executedAt: c.now,
        operationId
      };
      const changed = await tx.evidencePayload.updateMany({
        where: { ...where, image: { not: null } },
        data: { image: null }
      });
      if (changed.count !== 1) reject();
      return { disposition: '已销毁', label: '管理员执行销毁', detail, audit };
    }
    if (
      c.actor.role === 'SUPERVISOR' &&
      op.type === 'DESTROY_REQUEST' &&
      ['已归档', '销毁退回'].includes(row.status)
    )
      return { disposition: '销毁待复核', label: '申请销毁', detail };
    if (
      c.actor.role !== 'AUDITOR' ||
      row.status !== '销毁待复核' ||
      row.history.at(-1)?.by === c.actor.personId
    )
      reject();
    if (op.type === 'DESTROY_APPROVE')
      return { disposition: '已批准待销毁', label: '督导核准销毁', detail };
    if (op.type === 'DESTROY_REJECT')
      return { disposition: '销毁退回', label: '督导退回销毁', detail };
    reject();
  }
  const request =
    c.actor.role === 'SUPERVISOR' &&
    op.type === 'ARCHIVE' &&
    ['到期封存', '暂存超时', '退回'].includes(row.status);
  const review =
    c.actor.role === 'AUDITOR' &&
    row.status === '待复核' &&
    ['CONFIRM', 'REJECT'].includes(op.type) &&
    row.history.at(-1)?.by !== c.actor.personId;
  if (!request && !review) reject();
  const disposition = request
    ? '待复核'
    : op.type === 'CONFIRM'
      ? '已归档'
      : '退回';
  return {
    disposition,
    label: request ? '申请归档' : '督导' + disposition,
    detail: requiredText(op.proof)
  };
}
export async function follow(tx, c, op) {
  const admin =
    c.actor.role === 'ADMIN' &&
    op.type === 'ADMIN_REPLY' &&
    c.latest.FLOOR.fieldVersion >= 6;
  if (!admin && c.actor.role !== 'AUDITOR') reject();
  const row = (await register(tx, c, true)).entries.find(
    (r) => r.trackId === op.lineId
  );
  if (!row || row.version !== op.version) reject();
  const detail = requiredText(op.proof);
  const duration =
    Number.isInteger(op.minutes) && op.minutes >= 1 && op.minutes <= 1440;
  if (admin) {
    if (!duration || !row.escalated) reject();
    return {
      label: '管理员响应',
      detail,
      owner: row.owner ?? '待核',
      due: c.now + op.minutes * 60000
    };
  }
  if (row.escalated) reject();
  if (op.type === 'ESCALATE') {
    if (
      !duration ||
      c.latest.FLOOR.fieldVersion < 6 ||
      (!row.open && !row.tracking)
    )
      reject();
    return {
      label: '督导升级',
      escalated: true,
      detail,
      owner: row.owner ?? '待核',
      due: c.now + op.minutes * 60000
    };
  }
  if (c.latest.FLOOR.fieldVersion >= 6 && row.follow.at(-1)?.due < c.now)
    throw new Fault(409, '已超回查时间，请刷新等待自动升级');
  if (op.type === 'RESOLVE') {
    if (row.open || !row.tracking) reject();
    return { label: '核实销项', detail, owner: row.owner };
  }
  if (
    op.type !== 'FOLLOW' ||
    (!row.open && !row.tracking) ||
    !Number.isInteger(op.minutes) ||
    op.minutes <= 0 ||
    op.minutes > 1440
  )
    reject();
  return {
    label: row.tracking ? '追加跟进' : '发起追踪',
    detail,
    owner: row.owner,
    due: c.now + op.minutes * 60000
  };
}
export function followAlerts(c) {
  const latest = new Map();
  for (const e of c.events) if (e.item.startsWith('X-')) latest.set(e.item, e);
  return [...latest.values()]
    .filter((e) => e.snapshot.due < c.now)
    .map((e) => ({
      item: e.item,
      cycle: e.version,
      level: 'SUPERVISOR',
      recipient: '区域督导',
      dueAt: new Date(e.snapshot.due)
    }));
}
