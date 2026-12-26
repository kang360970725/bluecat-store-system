import {
  setup,
  enhanced,
  customize,
  carryable,
  freshCarry,
  project
} from './operations.mjs';
import { valueGap } from './valuation.mjs';
import { classify, baseTier } from './tiers.mjs';
import { activePolicy } from './policies.mjs';
import { traceGap } from './discrepancies.mjs';
import { suspended } from './recovery.mjs';
import { guardCourier } from './delivery.mjs';
import { isDeepStrictEqual } from 'node:util';
import { PrismaClient } from '@bluecat/handover-uat';
import {
  applyHandover,
  assertHandoverAccess,
  sheetStatus,
  isExternalRepair,
  isUnmade,
  pendingSignChecks
} from '../../packages/shared/src/handover.ts';
import { runtimeUrl } from './mysql.mjs';

export const connect = () => new PrismaClient({ datasourceUrl: runtimeUrl() });
import { randomUUID } from 'node:crypto';
import {
  currentStore,
  actorFor,
  roster,
  verifyDuty,
  seedDuties,
  Fault
} from './duties.mjs';
export { actorFor, Fault };
export const people = roster('FLOOR');
function toDb({ id, kind, status, version, owner, holder, ...details }) {
  return { id, kind, status, version, owner, holder: holder ?? null, details };
}
export async function initialize(
  db,
  id,
  post = 'FLOOR',
  full = true,
  fieldVersion = 3
) {
  await seedDuties(db, post);
  const people = roster(post);
  const common = { version: 1, status: 'DRAFT', owner: people.OUT };
  const lines =
    post === 'CASHIER'
      ? [
          {
            ...common,
            id: 'C01',
            kind: 'CASH',
            title: '前台 01 · 备用金',
            next: '双方独立实点，差额另核',
            holder: people.OUT,
            dueAt: Date.now() + 900000
          },
          {
            ...common,
            id: '052',
            kind: 'ACTION',
            title: '退款 052 · 待核到账',
            next: '核对退款原凭据，登记到账结果',
            dueAt: Date.now() + 1800000
          }
        ]
      : post === 'BAR'
        ? [
            {
              ...common,
              id: '027-2',
              kind: 'PORTION',
              title: '订单 027 · 第 2 杯 / 共 2 杯',
              next: '第 1 杯已送达。第 2 杯实取后送至 B06',
              holder: people.OUT,
              dueAt: Date.now() + 300000
            },
            {
              ...common,
              id: '031',
              kind: 'ACTION',
              title: '订单 031 · 批次待核',
              next: '暂停制作，核实批次和开封标识后再处理',
              dueAt: Date.now() + 900000
            }
          ]
        : [
            {
              ...common,
              id: 'A08',
              kind: 'FAULT',
              title: 'A08 机位 · 显卡异常',
              next: '核对现场情况，登记故障现象',
              dueAt: Date.now() + 3600000
            },
            {
              ...common,
              id: 'A12',
              kind: 'ACTION',
              title: 'A12 机位 · 离座复看',
              next: '顾客离座后复查耳机和桌面',
              requiredBeforeSign: true,
              dueAt: Date.now() + 1200000
            }
          ];
  await db.round.upsert({
    where: { id },
    update: {},
    create: {
      id,
      storeId: currentStore(),
      post,
      outgoing: people.OUT,
      fieldVersion,
      incoming: people.IN,
      version: 1,
      lines: {
        create: (full ? setup(lines, post, people.OUT, Date.now()) : lines).map(
          toDb
        )
      }
    }
  });
}
export function hydrate({ lines, receipts, ...round }, actor) {
  const sheet = {
    ...round,
    requiresSignature: round.post === 'FLOOR',
    sourceComplete: true,
    lines: lines.map(({ roundId, details, holder, ...row }) => ({
      ...details,
      ...row,
      ...(holder ? { holder } : {})
    }))
  };
  try {
    assertHandoverAccess(sheet, actor);
  } catch {
    throw new Fault(403, '无权访问该轮次');
  }
  return sheet;
}
const include = {
  following: { select: { id: true } },
  lines: { orderBy: { id: 'asc' } }
};
const labels = {
  CARRY: '接续到下一班',
  REPORT: '登记故障',
  RESTORE: '复机并登记旧件',
  SEND: '本人确认并交出',
  ACCEPT: '本人接收',
  DISPUTE: '提出异议',
  RESEND: '补充重发',
  COMPLETE: '登记复看结果',
  DISPATCH_REPAIR: '登记送修',
  REWORK_REPAIR: '未通过并返修',
  RETURN_REPAIR: '核对返件',
  CLOSE_REPAIR: '验收通过并归位',
  SIGN: '独立签字'
};
const prompts = {
  REPORT: { symptom: '故障现象' },
  RESTORE: { tag: '旧件标签，如 M08', proof: '复机核实结果' },
  DISPUTE: { reason: '异议原因' },
  RESEND: { correction: '补充核实后的下一步' },
  COMPLETE: { proof: '复看依据' },
  DISPATCH_REPAIR: { destination: '维修接收方', proof: '送修单号' },
  RETURN_REPAIR: { proof: '返件签收单号' },
  REWORK_REPAIR: {
    reason: '检测未通过原因',
    destination: '返修接收方',
    proof: '新返修单号'
  },
  CLOSE_REPAIR: { inspection: '检测通过依据', location: '归位位置' }
};
function fieldPrompts(type, row, sheet) {
  if (
    (type === 'SEND' && sheet.lines.some((l) => l.kind === 'CASH')) ||
    (type === 'ACCEPT' && row?.kind === 'CASH')
  )
    return { amount: '本人实点金额（元）' };
  if (type === 'COMPLETE' && sheet.post !== 'FLOOR')
    return {
      proof:
        row.kind === 'PORTION'
          ? '送达凭据'
          : row.id === '052'
            ? '到账核实凭据'
            : row.id === '031'
              ? '批次核验依据'
              : '原差额复核凭据'
    };
  return prompts[type] ?? {};
}
function carryLines(sheet) {
  if (enhanced(sheet)) return sheet.lines.filter(carryable);
  return sheet.lines.filter(
    (l) =>
      l.status === 'ACCEPTED' &&
      !l.completedAt &&
      ['ITEM', 'ACTION', 'PORTION', 'CASH'].includes(l.kind)
  );
}
function actions(sheet, actor) {
  if (sheet.following || suspended(sheet)) return [];
  const list = [];
  function add(type, row, label = labels[type]) {
    list.push({
      type,
      label,
      lineId: row?.id,
      version: (row || sheet).version,
      fields: Object.entries(fieldPrompts(type, row, sheet)).map(
        ([key, title]) => ({
          key,
          title
        })
      )
    });
  }
  const phase = sheetStatus(sheet);
  const unfinished = carryLines(sheet);
  if (
    actor.role === 'IN' &&
    phase === 'DONE' &&
    unfinished.length &&
    unfinished.every(
      (l) =>
        l.owner === actor.personId && (l.kind === 'ACTION' || actor.canHold)
    )
  )
    add('CARRY');
  for (const row of sheet.lines) {
    if (actor.role === 'OUT') {
      if (row.kind === 'FAULT') add('REPORT', row);
      if (row.kind === 'SWAP' && actor.canHold) add('RESTORE', row);
      if (row.status === 'DISPUTED') add('RESEND', row);
    }
    if (actor.role !== 'IN' || row.kind === 'NOTICE') continue;
    if (row.status === 'SENT') {
      if (actor.canHold || !['ITEM', 'CASH', 'PORTION'].includes(row.kind))
        add(
          'ACCEPT',
          row,
          isExternalRepair(row)
            ? '接手送修跟进'
            : row.kind === 'ITEM'
              ? '确认接物'
              : row.kind === 'CASH'
                ? '确认实收'
                : row.kind === 'PORTION'
                  ? isUnmade(row)
                    ? '接手待制'
                    : '确认实取'
                  : sheet.post === 'FLOOR'
                    ? '接手复看'
                    : '接手跟进'
        );
      add('DISPUTE', row);
    }
    if (row.status !== 'ACCEPTED' || row.completedAt) continue;
    if (row.kind === 'ACTION')
      add(
        'COMPLETE',
        row,
        sheet.post === 'FLOOR' ? '登记复看结果' : '登记核实结果'
      );
    if (
      row.kind === 'PORTION' &&
      actor.canHold &&
      row.holder === actor.personId
    )
      add('COMPLETE', row, '登记送达');
    if (row.kind === 'ITEM' && actor.canHold) {
      if (!row.repair) add('DISPATCH_REPAIR', row);
      else if (!row.repair.returnedAt) add('RETURN_REPAIR', row);
      else {
        add('CLOSE_REPAIR', row);
        add('REWORK_REPAIR', row);
      }
    }
  }
  if (
    actor.role === 'OUT' &&
    phase === 'PREPARING' &&
    !list.length &&
    !sheet.lines.some(
      (l) =>
        ['FAULT', 'SWAP'].includes(l.kind) ||
        (!actor.canHold && ['ITEM', 'PORTION', 'CASH'].includes(l.kind))
    )
  )
    add(
      'SEND',
      undefined,
      sheet.post === 'CASHIER' ? '交出钱箱及清单' : labels.SEND
    );
  if (
    actor.role === 'SUPERVISOR' &&
    phase === 'SIGNING' &&
    !pendingSignChecks(sheet).length
  )
    add('SIGN');
  return customize(sheet, actor, list);
}
export async function readRound(db, id, actor) {
  const row = await db.$transaction(
    (tx) =>
      tx.round.findUniqueOrThrow({
        where: { id },
        include: { ...include, receipts: { orderBy: { version: 'desc' } } }
      }),
    { isolationLevel: 'RepeatableRead' }
  );
  actor = await verifyDuty(db, actor);
  const sheet = hydrate(row, actor);
  const available = actions(sheet, actor).map(
    ({ run, ...descriptor }) => descriptor
  );
  const summary = project(sheet, actor);
  if (suspended(sheet)) {
    summary.unshift('管理接管中，原单暂停办理。实接与督导复核分别留痕。');
    if (
      actor.role !== 'SUPERVISOR' &&
      sheet.control.candidate === actor.personId &&
      sheet.control.status === 'ASSIGNED'
    ) {
      sheet.lines = [];
      row.receipts = [];
      summary.splice(1);
    }
  }
  for (const line of sheet.lines) {
    if (
      line.kind === 'CASH' &&
      line.receivedCents === undefined &&
      actor.role !== 'OUT'
    )
      delete line.outgoingCents;
  }
  return {
    sheet,
    phase: suspended(sheet) ? 'RECOVERY' : sheetStatus(sheet),
    actor: actor.personId,
    canHold: actor.canHold,
    actions: available,
    summary,
    receipts: row.receipts.map(
      ({ operationId, personId, version, acceptedAt, operation, changes }) => ({
        operationId,
        personId,
        version,
        acceptedAt,
        label:
          operation.type === 'COMPLETE' && sheet.post !== 'FLOOR'
            ? operation.lineId === '027-2'
              ? '登记送达'
              : '登记核实结果'
            : (changes.label ?? labels[operation.type]),
        lineId: operation.lineId,
        details:
          actor.role === 'IN' &&
          operation.type.startsWith('GAP_') &&
          !sheet.lines.find((l) => l.id === operation.lineId)?.gap
            ? '本班实接后可核对'
            : [
                  'COUNT',
                  'STOCK_OUT',
                  'REVISE_COUNT',
                  'REVISE_STOCK_OUT'
                ].includes(operation.type) &&
                (actor.personId === personId ||
                  sheet.lines.some(
                    (l) => l.id === operation.lineId && l.status === 'ACCEPTED'
                  ))
              ? [
                  operation.amount != null
                    ? '¥' + operation.amount
                    : operation.qty +
                      sheet.lines.find((l) => l.id === operation.lineId).unit,
                  operation.ref
                ].join(' · ')
              : (changes.details ??
                Object.keys(prompts[operation.type] ?? {})
                  .map((k) => operation[k])
                  .join(' · '))
      })
    )
  };
}
function receiptKey(roundId, personId, operationId) {
  if (
    typeof operationId !== 'string' ||
    !/^[-a-z0-9]{12,64}$/.test(operationId)
  )
    throw new Fault(400, '无效操作号');
  return { roundId_personId_operationId: { roundId, personId, operationId } };
}
export async function lookup(db, id, actor, operationId) {
  const row = await db.round.findUniqueOrThrow({ where: { id }, include });
  actor = await verifyDuty(db, actor);
  hydrate(row, actor);
  const result = await db.receipt.findUnique({
    where: receiptKey(id, actor.personId, operationId)
  });
  if (!result) throw new Fault(404, '未查到本人回执，请核实现场，勿重复交物');
  return result;
}
function validate(op) {
  if (
    !op ||
    typeof op !== 'object' ||
    typeof op.type !== 'string' ||
    !/^[A-Z_]{2,32}$/.test(op.type) ||
    !Number.isSafeInteger(op.version)
  )
    throw new Fault(400, '操作或版本有误');
  if (!Object.hasOwn(labels, op.type)) return;
  const fields = Object.keys(prompts[op.type] ?? {});
  const keys = ['type', 'version', ...fields];
  if (['SEND', 'ACCEPT'].includes(op.type)) keys.push('amount');
  if (op.type === 'SIGN' && Object.hasOwn(op, 'opinion')) {
    keys.push('opinion');
    fields.push('opinion');
  }
  if (!['SEND', 'SIGN', 'CARRY'].includes(op.type)) {
    keys.push('lineId');
    fields.push('lineId');
  }
  if (
    Object.keys(op).some((k) => !keys.includes(k)) ||
    fields.some(
      (k) => typeof op[k] !== 'string' || !op[k].trim() || op[k].length > 200
    )
  )
    throw new Fault(400, '请核对本次操作的必填内容');
  if (op.type === 'RESTORE' && !/^[A-Z][A-Z0-9-]{1,31}$/.test(op.tag))
    throw new Fault(
      400,
      '标签请使用大写字母开头的 2 至 32 位英文、数字或短横线'
    );
}
export async function submit(
  db,
  id,
  actor,
  operationId,
  operation,
  rootId = id
) {
  validate(operation);
  const where = receiptKey(id, actor.personId, operationId);
  return db.$transaction(
    async (tx) => {
      // Serialize the aggregate before checking the receipt so concurrent retries see the first commit.
      await tx.$queryRaw`SELECT id FROM uat_round WHERE id=${id} FOR UPDATE`;
      const row = await tx.round.findUniqueOrThrow({ where: { id }, include });
      actor = await verifyDuty(tx, actor, true);
      const before = hydrate(row, actor);
      const existing = await tx.receipt.findUnique({ where });
      if (existing) {
        if (!isDeepStrictEqual(existing.operation, operation))
          throw new Fault(409, '同一操作号不能更换内容');
        return existing;
      }
      const allowed = actions(structuredClone(before), actor).find(
        (a) => a.type === operation.type && a.lineId === operation.lineId
      );
      if (!allowed || allowed.version !== operation.version)
        throw new Fault(409, '当前身份或记录状态已变化，请刷新核对');
      if (enhanced(before) && operation.type === 'SIGN' && !operation.opinion)
        throw new Fault(400, '请填写独立现场意见');
      const acceptedAt = new Date();
      if (operation.type === 'CARRY') {
        if (before.post === 'FLOOR' && enhanced(before))
          await guardCourier(tx, rootId, before.incoming);
        const child = randomUUID();
        const shiftNo = before.shiftNo + 1;
        const next = roster(before.post, shiftNo);
        if (next.IN === actor.personId && before.fieldVersion >= 2)
          next.IN = roster(before.post, shiftNo + 1).IN;
        if (before.incoming !== actor.personId || next.IN === actor.personId)
          throw new Fault(409, '请核对前后班人员，连续值守另行登记');
        const carried = enhanced(before)
          ? freshCarry(before, +acceptedAt).map(toDb)
          : carryLines(before).map((l) => {
              const nextLine = {
                ...l,
                origin: l.origin ?? id,
                fromRound: id,
                fromVersion: l.version,
                status: 'DRAFT',
                version: 1
              };
              if (l.kind === 'CASH') {
                delete nextLine.outgoingCents;
                delete nextLine.receivedCents;
                nextLine.next = '本班重新独立实点，历史差额另核';
                nextLine.dueAt = +acceptedAt + 900000;
              }
              return toDb(nextLine);
            });
        await tx.round.create({
          data: {
            id: child,
            storeId: before.storeId,
            previousId: id,
            fieldVersion: before.fieldVersion,
            post: before.post,
            shiftNo,
            outgoing: actor.personId,
            incoming: next.IN,
            version: 1,
            lines: { create: carried }
          }
        });
        await tx.round.update({
          where: { id, version: before.version },
          data: { version: { increment: 1 } }
        });
        return tx.receipt.create({
          data: {
            roundId: id,
            personId: actor.personId,
            operationId,
            operation,
            acceptedAt,
            version: before.version + 1,
            changes: { following: child, items: carried.map((x) => x.id) }
          }
        });
      }
      let sheet;
      const { amount, ...command } = operation;
      if (allowed.run) {
        sheet = allowed.run(operation, +acceptedAt);
      } else {
        if (allowed.fields.some((f) => f.key === 'amount')) {
          if (
            typeof amount !== 'string' ||
            !/^\d{1,8}(\.\d{1,2})?$/.test(amount)
          )
            throw new Fault(400, '请独立实点并填写金额，最多两位小数');
          const [whole, decimal = ''] = amount.split('.');
          command[
            operation.type === 'SEND' ? 'outgoingCents' : 'receivedCents'
          ] = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
        } else if (amount !== undefined)
          throw new Fault(400, '非钱箱动作不可填入金额');
        try {
          if (
            enhanced(before) &&
            operation.type === 'SEND' &&
            before.post === 'CASHIER'
          )
            command.outgoingCents = before.lines.find(
              (l) => l.kind === 'CASH'
            ).counts.OUT.cents;
          sheet = applyHandover(before, actor, command, +acceptedAt);
          if (command.type === 'ACCEPT')
            traceGap(
              sheet.lines.find((l) => l.id === command.lineId),
              sheet,
              actor.personId,
              +acceptedAt,
              '接手跟进',
              '原差异继续追踪'
            );
          if (enhanced(before) && command.type === 'RESEND') {
            const original = before.lines.find((l) => l.id === command.lineId);
            const reissued = sheet.lines.find((l) => l.id === command.lineId);
            reissued.next = original.next + ' · 补核 ' + command.correction;
          }
          if (command.receivedCents !== undefined) {
            const cash = sheet.lines.find((l) => l.id === command.lineId);
            const delta = cash.receivedCents - cash.outgoingCents;
            if (delta !== 0)
              sheet.lines.push({
                id: 'DIFF-' + before.shiftNo,
                owner: actor.personId,
                kind: 'ACTION',
                status: 'ACCEPTED',
                version: 1,
                dueAt: cash.dueAt,
                title: '备用金差额 · 第 ' + (before.shiftNo + 1) + ' 轮',
                sourceLineId: cash.id,
                origin: id,
                next:
                  '差额 ¥' +
                  (delta / 100).toFixed(2) +
                  '，等待独立复核。只登记凭据，不扣款、不记账'
              });
            cash.next = '钱箱已实收，差额与原账分别处理';
          }
        } catch (e) {
          throw new Fault(409, e.message);
        }
      }
      await tx.round.update({
        where: { id, version: before.version },
        data: { version: sheet.version, signedBy: sheet.signedBy }
      });
      const changes = [];
      for (const item of sheet.lines) {
        const previous = before.lines.find((l) => l.id === item.id);
        if (previous?.version === item.version) continue;
        if (!previous && item.gap) {
          const rule = await tx.workEvent.findFirst({
            where: { rootId, item: 'RULES' },
            orderBy: { version: 'desc' }
          });
          item.gap.policy = activePolicy(rule ? [rule] : []);
          if (before.fieldVersion >= 4) {
            const tiers = await tx.workEvent.findFirst({
              where: { rootId, item: 'TIERS' },
              orderBy: { version: 'desc' }
            });
            item.gap.tier = classify(
              item.gap,
              tiers?.snapshot.rule ?? baseTier
            );
            if (before.fieldVersion >= 5) {
              const p = await tx.workEvent.findFirst({
                where: { rootId, item: 'PRICE-' + item.gap.source },
                orderBy: { version: 'desc' }
              });
              valueGap(item.gap, p?.snapshot);
            }
          }
        }
        const data = toDb(item);
        if (previous)
          await tx.line.update({
            where: {
              roundId_id: { roundId: id, id: item.id },
              version: previous.version
            },
            data
          });
        else await tx.line.create({ data: { ...data, roundId: id } });
        changes.push({ previous: previous ?? null, current: item });
      }
      return tx.receipt.create({
        data: {
          roundId: id,
          personId: actor.personId,
          operationId,
          operation,
          acceptedAt,
          version: sheet.version,
          changes: {
            lines: changes,
            label: allowed.label,
            ...(operation.type === 'SIGN' && operation.opinion
              ? { details: operation.opinion }
              : {}),
            ...(allowed.run
              ? {
                  details: [
                    'STOCK_OUT',
                    'COUNT',
                    'REVISE_COUNT',
                    'REVISE_STOCK_OUT'
                  ].includes(operation.type)
                    ? '已独立记录'
                    : allowed.fields.map((f) => operation[f.key]).join(' · ')
                }
              : {}),
            signedBy: sheet.signedBy ?? null
          }
        }
      });
    },
    { isolationLevel: 'ReadCommitted' }
  );
}

// Read-only projection. Custody commands lock the original portion separately.
export async function portionSummary(db, barId) {
  return db.$transaction(
    async (tx) => {
      let key = barId;
      for (let i = 0; i <= 1000; i++) {
        const row = await tx.round.findUniqueOrThrow({
          where: { id: key },
          select: {
            storeId: true,
            post: true,
            following: { select: { id: true } },
            lines: {
              where: { kind: { in: ['PORTION', 'NOTICE'] } },
              select: { id: true, holder: true, details: true }
            }
          }
        });
        if (row.storeId !== currentStore() || row.post !== 'BAR')
          throw new Fault(403, '余单范围不一致');
        if (!row.following)
          return row.lines
            .filter((l) => !l.details.managerOnly)
            .map((l) => ({
              id: l.id,
              title: l.details.title,
              holder: l.holder,
              ...(l.details.target
                ? {
                    target: l.details.target,
                    ...(l.details.delivery
                      ? { delivery: l.details.delivery }
                      : {}),
                    cancelled: !!l.details.cancelled,
                    paused: !!l.details.paused
                  }
                : {}),
              delivered: !!l.details.completedAt && !l.details.cancelled
            }));
        key = row.following.id;
      }
      throw new Fault(409, '请核对轮次关联');
    },
    { isolationLevel: 'RepeatableRead' }
  );
}
