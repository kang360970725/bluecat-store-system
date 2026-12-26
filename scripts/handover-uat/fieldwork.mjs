import {
  grantFor,
  managed,
  checkGrant,
  changeGrant,
  escalateOverdue,
  escalateAlerts
} from './governance.mjs';
import { priceChange } from './valuation.mjs';
import { createHash } from 'node:crypto';
import { register, gapReminders } from './ledger.mjs';
import { policyChange, retention } from './policies.mjs';
import { auditor } from './duties.mjs';
import {
  recoveries,
  recordRecovery,
  recoveryAlerts,
  suspended
} from './recovery.mjs';
import { normalizePhoto, storePhoto } from './evidence.mjs';
import { dueAlerts, reconcile, acknowledge } from './alerts.mjs';
import { deliveryQueue, recordDelivery } from './delivery.mjs';
import { isDeepStrictEqual } from 'node:util';
import { actorFor, verifyDuty, currentStore, Fault } from './duties.mjs';
import { checks, recordCheck, inspectionRoot } from './inspections.mjs';

const manager = () => actorFor('SUPERVISOR', 'FLOOR');
export function validateCommand(actions, op) {
  const action = actions.find(
    (a) =>
      a.lineId === op.lineId && a.type === op.type && a.version === op.version
  );
  if (!action) throw new Fault(409, '操作已变化，请刷新后重新核对');
  const allowed = [
    'lineId',
    'type',
    'version',
    ...action.fields.map((f) => f.key)
  ];
  if (
    Object.keys(op).some((k) => !allowed.includes(k)) ||
    action.fields.some(
      ({ key, options }) =>
        typeof op[key] !== 'string' ||
        !op[key].trim() ||
        op[key] !== op[key].trim() ||
        op[key].length > 200 ||
        (options && !options.includes(op[key]))
    )
  )
    throw new Fault(400, '请核对本次操作的必填项和选项');
}
// Only the internal timer may reconcile alerts without an active manager grant.
const alertScan = Symbol('alertScan');
// Lock in a fixed order and follow the unique successor while CARRY may run.
export async function contextFor(
  tx,
  roots,
  identity,
  scope,
  write,
  access = 'REVIEW'
) {
  const latest = {};
  let day;
  for (const post of ['FLOOR', 'BAR', 'CASHIER']) {
    let id = roots[post];
    for (let i = 0; i <= 1000; i++) {
      if (write)
        await tx.$queryRaw`SELECT id FROM uat_round WHERE id=${id} FOR UPDATE`;
      const row = await tx.round.findUniqueOrThrow({
        where: { id },
        include: { following: { select: { id: true } } }
      });
      if (
        row.post !== post ||
        row.storeId !== currentStore() ||
        row.shiftNo !== i
      )
        throw new Fault(403, '当班轮次不匹配');
      if (i === 0 && post === 'FLOOR') day = inspectionRoot(row);
      if (!row.following) {
        latest[post] = row;
        break;
      }
      id = row.following.id;
    }
    if (!latest[post]) throw new Fault(409, '请核实轮次关联');
  }
  const actor =
    scope === alertScan ? manager() : await verifyDuty(tx, identity, write);
  if (['finance', 'admin'].includes(scope)) {
    if (actor.role !== scope.toUpperCase())
      throw new Fault(403, '当前岗位无权办理');
  } else if (scope === 'audit') {
    if (actor.role !== 'AUDITOR') throw new Fault(403, '仅限督导');
  } else if (scope === 'manager') {
    if (actor.role !== 'SUPERVISOR') throw new Fault(403, '仅限店长检查');
    for (const post of ['BAR', 'CASHIER'])
      await verifyDuty(tx, actorFor('SUPERVISOR', post), write);
  } else if (scope !== alertScan) {
    const round = latest[actor.post];
    if (
      scope !== round.id ||
      actor.role === 'SUPERVISOR' ||
      actor.personId !== (actor.role === 'IN' ? round.incoming : round.outgoing)
    )
      throw new Fault(409, '请在当前授权班次办理');
  }
  const events = await tx.workEvent.findMany({
    where: { rootId: roots.FLOOR },
    orderBy: { version: 'asc' }
  });
  const c = {
    actor,
    latest,
    day,
    events,
    now: Date.now(),
    rootId: roots.FLOOR
  };
  if (scope === 'audit') checkGrant(c, access);
  return c;
}
export function inspectionBoard(db, roots) {
  return db.$transaction(
    async (tx) => {
      const context = await contextFor(tx, roots, manager(), 'manager', false);
      return {
        day: inspectionRoot({ createdAt: context.now }),
        alerts: await tx.alert.findMany({
          where: {
            rootId: context.rootId,
            resolvedAt: null,
            item: { startsWith: 'I-' }
          }
        }),
        rows: checks(context)
      };
    },
    { isolationLevel: 'RepeatableRead' }
  );
}
const stamp = (n) =>
  new Date(n + 28800000).toISOString().slice(5, 16).replace('T', ' ');
export async function employeeQueue(db, roots, identity, scope) {
  return (await employeeWork(db, roots, identity, scope)).queue;
}
export function employeeWork(db, roots, identity, scope) {
  return db.$transaction(
    async (tx) => {
      const c = await contextFor(tx, roots, identity, scope, false);
      const queue = checks(c).map((row) => ({
        id: row.id,
        owner: row.owner,
        kind: 'FIELD',
        status: row.status,
        dueAt: row.dueAt,
        title:
          row.day.slice(5) +
          ' ' +
          row.name +
          ' · ' +
          row.code +
          ' ' +
          row.title,
        progress: row.status,
        next: row.point + ' · ' + row.trail.at(-1).proof,
        display: [
          '跟进 ' +
            row.owner +
            ' · 原期限 ' +
            stamp(row.dueAt) +
            (row.nextDue ? ' · 下次 ' + stamp(row.nextDue) : '') +
            (row.overdue ? ' · 已逾期' : ''),
          row.trail[0].proof
        ],
        actions: row.actions
      }));
      const receipts = c.events
        .filter((e) => e.scope === scope && e.personId === c.actor.personId)
        .map((e) => ({
          ...receipt(e),
          lineId: e.item,
          label: e.snapshot.label,
          details: e.snapshot.detail ?? e.operation.proof
        }));
      const alerts = await tx.alert.findMany({
        where: {
          rootId: c.rootId,
          recipient: c.actor.personId,
          resolvedAt: null
        }
      });
      return {
        queue: (await recoveries(tx, c)).concat(
          queue,
          await deliveryQueue(tx, c)
        ),
        receipts,
        alerts
      };
    },
    { isolationLevel: 'RepeatableRead' }
  );
}
function key(roots, personId, operationId) {
  if (
    typeof operationId !== 'string' ||
    !/^w-[-a-z0-9]{10,62}$/.test(operationId)
  )
    throw new Fault(400, '无效操作号');
  return {
    rootId_personId_operationId: { rootId: roots.FLOOR, personId, operationId }
  };
}
function receipt(e) {
  return {
    operationId: e.operationId,
    personId: e.personId,
    version: e.version,
    acceptedAt: e.acceptedAt
  };
}
export function fieldLookup(db, roots, actor, scope, operationId) {
  return db.$transaction(async (tx) => {
    await verifyDuty(tx, actor);
    const e = await tx.workEvent.findUnique({
      where: key(roots, actor.personId, operationId)
    });
    if (!e || e.scope !== scope)
      throw new Fault(404, '未查到本人本轮回执，请核实现场');
    return receipt(e);
  });
}
export function recordWork(db, roots, identity, scope, data) {
  const { operation: op, operationId } = data ?? {};
  const candidate =
    scope === 'audit' ? auditor() : scope === 'manager' ? manager() : identity;
  const where = key(roots, candidate.personId, operationId);
  if (!op || typeof op.lineId !== 'string' || typeof op.type !== 'string')
    throw new Fault(400, '无效办理项');
  return db.$transaction(
    async (tx) => {
      const c = await contextFor(tx, roots, candidate, scope, true);
      const prior = await tx.workEvent.findUnique({ where });
      if (prior) {
        if (prior.scope !== scope || !isDeepStrictEqual(prior.operation, op))
          throw new Fault(409, '同一回执不可更换操作');
        return receipt(prior);
      }
      const policy = op.lineId === 'RULES' || op.lineId.startsWith('KEEP-');
      const delivery = op.lineId.startsWith('D-');
      const recovery = op.lineId.startsWith('T-');
      let snapshot;
      if (policy) snapshot = policyChange(c, op, checks(c));
      else {
        const row = (
          recovery
            ? await recoveries(tx, c)
            : delivery
              ? await deliveryQueue(tx, c)
              : checks(c)
        ).find((r) => r.id === op.lineId);
        if (!row) throw new Fault(403, '无权办理此项');
        validateCommand(row.actions, op);
        snapshot = recovery
          ? await recordRecovery(tx, c, row, op)
          : delivery
            ? await recordDelivery(tx, c, row, op)
            : await recordCheck(tx, c, row, op);
      }
      const entry = await tx.workEvent.create({
        data: {
          ...where.rootId_personId_operationId,
          scope,
          item: op.lineId,
          operation: op,
          version: op.version + 1,
          acceptedAt: new Date(c.now),
          snapshot
        }
      });
      if (!delivery) {
        c.events.push(entry);
        await updateAlerts(tx, c);
      }
      return receipt(entry);
    },
    { isolationLevel: 'ReadCommitted' }
  );
}

export async function uploadEvidence(db, roots, identity, scope, data) {
  const image = await normalizePhoto(data?.image);
  return db.$transaction(
    async (tx) => {
      const c = await contextFor(
        tx,
        roots,
        scope === 'manager' ? manager() : identity,
        scope,
        true
      );
      const row = checks(c).find((r) => r.id === data.lineId);
      if (!row) throw new Fault(403, '不可提交此检查项');
      const action = row.actions.find((a) => a.type === data.type);
      return storePhoto(tx, c, row, action, data, image);
    },
    { isolationLevel: 'ReadCommitted' }
  );
}
async function auditChecks(tx, c) {
  const escalations = await tx.alert.findMany({
    where: { rootId: c.rootId, recipient: c.actor.personId, resolvedAt: null },
    select: { item: true }
  });
  const items = new Set(escalations.map((a) => a.item));
  return checks(c).filter(
    (r) => r.status === '督导待核' || r.auditor || items.has(r.id)
  );
}
export function previewPhoto(db, roots, id, audit = false) {
  return db.$transaction(async (tx) => {
    const c = audit
      ? await contextFor(tx, roots, auditor(), 'audit', false)
      : await contextFor(tx, roots, manager(), 'manager', false);
    const visible = audit
      ? (await auditChecks(tx, c)).some((r) =>
          r.trail.some((t) => t.imageId === id)
        )
      : c.events.some((e) => e.snapshot.imageId === id);
    if (!visible) throw new Fault(404, '未找到已提交照片');
    const meta = retention(checks(c), c.events, c.now).find((p) => p.id === id);
    if (!meta || !['留存中', '未结保护'].includes(meta.state))
      throw new Fault(403, '证据已封存，需登记延长留存后调阅');
    const photo = await tx.evidence.findFirst({
      where: { rootId: c.rootId, id }
    });
    if (photo && c.latest.FLOOR.fieldVersion >= 6) {
      const payload = await tx.evidencePayload.findFirst({
        where: { id, rootId: c.rootId }
      });
      if (!payload?.image) throw new Fault(403, '照片已销毁或原件缺失');
      photo.image = payload.image;
    }
    if (
      !photo ||
      photo.digest !== meta.digest ||
      createHash('sha256').update(photo.image).digest('hex') !== meta.digest
    )
      throw new Fault(409, '证据完整性校验失败，请核实原件');
    return {
      image: Buffer.from(photo.image).toString('base64'),
      time: photo.capturedAt,
      person: photo.actor,
      item: photo.item
    };
  });
}
export async function syncAlerts(db, roots, now) {
  return db.$transaction(
    async (tx) => {
      const c = await contextFor(tx, roots, null, alertScan, true);
      if (now) c.now = now;
      await escalateOverdue(tx, c);
      return updateAlerts(tx, c);
    },
    { isolationLevel: 'ReadCommitted' }
  );
}
export function ackAlert(db, roots, actor, scope, data) {
  return db.$transaction(
    async (tx) => {
      const c = await contextFor(
        tx,
        roots,
        scope === 'audit' ? auditor() : scope === 'manager' ? manager() : actor,
        scope,
        true
      );
      return acknowledge(tx, c.rootId, c.actor.personId, data);
    },
    { isolationLevel: 'ReadCommitted' }
  );
}

async function updateAlerts(tx, c) {
  const all = { ...c, actor: manager() };
  const risks = await recoveries(tx, all);
  return reconcile(
    tx,
    c.rootId,
    [
      ...dueAlerts([...checks(all), ...(await gapReminders(tx, c))], c.now),
      ...recoveryAlerts(risks, c.now),
      ...followAlerts(c),
      ...escalateAlerts(c)
    ],
    c.now
  );
}
export function controlBoard(db, roots, scope) {
  return db.$transaction(
    async (tx) => {
      const audit = scope === 'audit';
      const c = await contextFor(
        tx,
        roots,
        audit ? auditor() : manager(),
        scope,
        false
      );
      const rows = await recoveries(tx, c);
      if (audit)
        for (const row of await auditChecks(tx, c)) {
          rows.push({
            id: row.id,
            title:
              row.day + ' · ' + row.name + ' ' + row.code + ' ' + row.title,
            progress: row.status,
            display: [
              row.point +
                ' · ' +
                row.owner +
                ' 整改' +
                (row.reviewer ? ' · ' + row.reviewer + ' 初核' : ' · 尚未初核')
            ],
            actions: row.actions,
            trail: row.trail.map((t) => ({
              by: t.person,
              at: t.time,
              label: t.label,
              detail: t.proof,
              imageId: t.imageId
            })),
            dueAt: row.nextDue,
            active: row.open
          });
        }
      const alerts = await tx.alert.findMany({
        where: {
          rootId: c.rootId,
          recipient: c.actor.personId,
          resolvedAt: null
        }
      });
      return { rows, alerts, person: c.actor.personId };
    },
    { isolationLevel: 'RepeatableRead' }
  );
}

export function registry(db, roots, audit = false, regional = false) {
  return db.$transaction(
    async (tx) => {
      const c = await contextFor(
        tx,
        roots,
        audit ? auditor() : manager(),
        audit ? 'audit' : 'manager',
        false,
        regional ? 'VIEW' : 'REVIEW'
      );
      const result = await register(tx, c, audit);
      if (regional) {
        const grant = grantFor(c);
        result.access = grant.active;
        result.grantVersion = grant.version;
        result.governed = managed(c);
      }
      return result;
    },
    { isolationLevel: 'RepeatableRead' }
  );
}

import { officeActor } from './duties.mjs';
import { financeBoard, financeAction, changeTier } from './finance.mjs';
import { archive, disposalRows, follow, followAlerts } from './oversight.mjs';

export function office(db, roots, scope, body) {
  if (!['audit', 'manager', 'finance', 'admin'].includes(scope))
    throw new Fault(403, '仅限本机管理台');
  const write = body !== undefined;
  return db.$transaction(
    async (tx) => {
      const tracking =
        typeof body?.operation?.lineId === 'string' &&
        body.operation.lineId.startsWith('X-');
      const c = await contextFor(
        tx,
        roots,
        officeActor(scope),
        scope,
        write,
        tracking ? 'TRACK' : 'REVIEW'
      );
      if (
        scope === 'audit' &&
        body?.grantVersion !== undefined &&
        body.grantVersion !== grantFor(c).version
      )
        throw new Fault(409, '分店权限已变化，请刷新');
      if (c.latest.FLOOR.fieldVersion < 4)
        throw new Fault(409, '历史组保留原流程，请使用新版演练组');
      if (!write) {
        const data = scope === 'manager' ? {} : await financeBoard(tx, c);
        if (['manager', 'audit'].includes(scope))
          data.photos = await disposalRows(tx, c);
        if (scope === 'admin' && managed(c)) {
          data.photos = (await disposalRows(tx, c)).filter((p) =>
            ['已批准待销毁', '已销毁'].includes(p.status)
          );
          data.grant = grantFor(c);
          data.escalations = (await register(tx, c, true)).entries
            .filter((r) => r.escalated)
            .map(
              ({ trackId, version, title, kind, status, owner, follow }) => ({
                id: trackId,
                version,
                title,
                kind,
                status,
                owner,
                follow
              })
            );
        }
        return {
          ...data,
          governed: c.latest.FLOOR.fieldVersion >= 6,
          modern: c.latest.FLOOR.fieldVersion >= 5,
          now: c.now
        };
      }
      if (body?.ack && scope === 'finance')
        return acknowledge(tx, c.rootId, c.actor.personId, body.ack);
      const op = body?.operation;
      if (
        !op ||
        typeof op.lineId !== 'string' ||
        !Number.isSafeInteger(op.version) ||
        op.lineId.length > 64
      )
        throw new Fault(400, '请核对操作');
      const keys = ['type', 'lineId', 'version'];
      if (op.lineId === 'REGION') keys.push('level', 'days', 'proof');
      else if (op.lineId.startsWith('PRICE-')) {
        keys.push('unit', 'proof');
        if (op.type === 'PRICE') {
          keys.push('price');
          if (c.latest.CASHIER.fieldVersion >= 6)
            keys.push('origin', 'document', 'days');
        }
      } else if (op.lineId === 'TIERS')
        keys.push('first', 'second', 'audit', 'finance', 'link', 'reason');
      else {
        keys.push('proof');
        if (op.type === 'DESTROY_EXECUTE' && op.lineId.startsWith('KEEP-'))
          keys.push('confirm');
        if (op.lineId.startsWith('F-')) {
          keys.push('ruleVersion', 'round', 'lineVersion');
          if (['LINK', 'FINISH', 'VOID'].includes(op.type)) keys.push('code');
          if (op.type === 'LINK') keys.push('unit', 'delta');
          if (op.type === 'FINISH') keys.push('receipt');
          if (op.type === 'PROPOSE') keys.push('cause', 'plan');
          if (op.type === 'VALUE') keys.push('priceVersion');
          if (op.type === 'LINK' && c.latest.CASHIER.fieldVersion >= 5)
            keys.push('amount');
          if (op.type === 'MATCH')
            keys.push(
              'outcome',
              'amount',
              'code',
              'receipt',
              'quantity',
              'unit',
              'minutes'
            );
          if (op.type === 'CHASE') keys.push('minutes');
        }
        if (op.lineId.startsWith('X-')) keys.push('minutes');
      }
      if (Object.keys(op).some((k) => !keys.includes(k)))
        throw new Fault(400, '办理字段不匹配');
      const where = key(roots, c.actor.personId, body.operationId);
      const existing = await tx.workEvent.findUnique({ where });
      if (existing) {
        if (
          existing.scope !== scope ||
          !isDeepStrictEqual(existing.operation, op)
        )
          throw new Fault(409, '同一回执不能更换内容');
        return receipt(existing);
      }
      let snapshot;
      if (op.lineId === 'REGION') snapshot = changeGrant(c, op);
      else if (op.lineId.startsWith('PRICE-')) snapshot = priceChange(c, op);
      else if (op.lineId === 'TIERS') snapshot = changeTier(c, op);
      else if (op.lineId.startsWith('F-'))
        snapshot = await financeAction(tx, c, op, body.operationId);
      else if (op.lineId.startsWith('KEEP-'))
        snapshot = await archive(tx, c, op, body.operationId);
      else if (op.lineId.startsWith('X-')) snapshot = await follow(tx, c, op);
      else throw new Fault(400, '无效办理项');
      const entry = await tx.workEvent.create({
        data: {
          ...where.rootId_personId_operationId,
          scope,
          item: op.lineId,
          operation: op,
          version: op.version + 1,
          acceptedAt: new Date(c.now),
          snapshot
        }
      });
      c.events.push(entry);
      await updateAlerts(tx, c);
      return receipt(entry);
    },
    { isolationLevel: write ? 'ReadCommitted' : 'RepeatableRead' }
  );
}
