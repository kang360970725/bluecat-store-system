/** A roster assignment is a candidate for a handover, never a custody grant. */
export interface HandoverContext {
  asOf: string;
  assignments: {
    assignmentId: string;
    storeId: string;
    storeName: string;
    positionId: string;
    positionName: string;
    workDate: string;
    startsAt: string;
    endsAt: string;
    phase: 'CURRENT' | 'UPCOMING' | 'ENDED';
    hasInPunch: boolean;
    hasOutPunch: boolean;
  }[];
}

export type HandoverPost = 'FLOOR' | 'CASHIER' | 'BAR';
export type HandoverLineKind =
  | 'ACTION'
  | 'ITEM'
  | 'CASH'
  | 'PORTION'
  | 'EMPTY'
  | 'NOTICE'
  | 'SWAP'
  | 'FAULT'
  | 'DESK'
  | 'STOCK'
  | 'BAG'
  | 'ZONE'
  | 'SEAT'
  | 'CLEAN'
  | 'GEAR'
  | 'LAST'
  | 'BATCH';
export interface HandoverLine {
  id: string;
  kind: HandoverLineKind;
  title: string;
  next: string;
  dueAt: number;
  status: 'DRAFT' | 'SENT' | 'DISPUTED' | 'ACCEPTED';
  version: number;
  reason?: string;
  owner: string;
  holder?: string;
  stage?: '待制' | '在制' | '已做好' | '已取待送';
  outgoingCents?: number;
  receivedCents?: number;
  requiredBeforeSign?: boolean;
  completedAt?: number;
  sourceLineId?: string;
  fault?: string;
  repair?: {
    destination: string;
    proof: string;
    dispatchedAt: number;
    returnedAt?: number;
    returnProof?: string;
    inspection?: string;
    location?: string;
  };
}
export interface HandoverSheet {
  storeId: string;
  id: string;
  post: HandoverPost;
  outgoing: string;
  incoming: string;
  requiresSignature: boolean;
  signedBy?: string;
  sourceComplete: boolean;
  version: number;
  lines: HandoverLine[];
}

export function pendingSignChecks(sheet: HandoverSheet) {
  return sheet.lines.filter(
    (line) => line.requiredBeforeSign && line.completedAt === undefined
  );
}

export function sheetStatus(sheet: HandoverSheet) {
  const required = sheet.lines.filter((line) => line.kind !== 'NOTICE');
  if (
    !sheet.sourceComplete ||
    !required.length ||
    required.some((line) => line.status === 'DRAFT')
  )
    return 'PREPARING';
  if (required.some((line) => line.status !== 'ACCEPTED')) return 'RECEIVING';
  return sheet.requiresSignature && !sheet.signedBy ? 'SIGNING' : 'DONE';
}

export type HandoverOperation =
  | { type: 'ADD'; version: number; title: string; next: string; dueAt: number }
  | { type: 'SEND'; version: number; outgoingCents?: number }
  | { type: 'ACCEPT'; lineId: string; version: number; receivedCents?: number }
  | { type: 'DISPUTE'; lineId: string; version: number; reason: string }
  | { type: 'RESEND'; lineId: string; version: number; correction: string }
  | {
      type: 'RESTORE';
      lineId: string;
      version: number;
      proof: string;
      tag: string;
    }
  | {
      type: 'DISPATCH_REPAIR';
      lineId: string;
      version: number;
      destination: string;
      proof: string;
    }
  | { type: 'REPORT'; lineId: string; version: number; symptom: string }
  | {
      type: 'REWORK_REPAIR';
      lineId: string;
      version: number;
      reason: string;
      destination: string;
      proof: string;
    }
  | { type: 'RETURN_REPAIR'; lineId: string; version: number; proof: string }
  | {
      type: 'CLOSE_REPAIR';
      lineId: string;
      version: number;
      inspection: string;
      location: string;
    }
  | { type: 'SIGN'; version: number }
  | { type: 'COMPLETE'; lineId: string; version: number; proof: string };

export interface HandoverActor {
  personId: string;
  storeId: string;
  post: HandoverPost;
  role: 'OUT' | 'IN' | 'SUPERVISOR';
  onDuty: boolean;
  canSign: boolean;
  canHold: boolean;
}

export function assertHandoverAccess(
  sheet: HandoverSheet,
  actor: HandoverActor
) {
  const id = actor.personId;
  if (
    !id ||
    actor.storeId !== sheet.storeId ||
    actor.post !== sheet.post ||
    !(
      (actor.role === 'OUT' && sheet.outgoing === id) ||
      (actor.role === 'IN' && sheet.incoming === id) ||
      (actor.role === 'SUPERVISOR' && actor.canSign)
    )
  )
    throw new Error('无权操作当前门店和岗位');
}

export function isExternalRepair(line: HandoverLine) {
  return (
    line.kind === 'ITEM' &&
    !!line.repair &&
    line.repair.returnedAt === undefined
  );
}

export function isUnmade(line: HandoverLine) {
  return line.kind === 'PORTION' && line.stage === '待制';
}
function amount(value?: number) {
  if (value === undefined || !Number.isSafeInteger(value) || value < 0)
    throw new Error('请填写本人的实点金额，精确到分');
  return value;
}

function note(value: string) {
  if (!value.trim() || value.trim().length > 200)
    throw new Error('请填写 1 至 200 字的依据或原因');
  return value.trim();
}

/** Apply one command to a copy. The caller resolves the actor and persists the
 * new version and receipt atomically. Completion never implies acceptance. */
export function applyHandover(
  current: HandoverSheet,
  actor: HandoverActor,
  op: HandoverOperation,
  now: number
): HandoverSheet {
  assertHandoverAccess(current, actor);
  if (!actor.onDuty) throw new Error('请先核实到岗情况');
  const sheet = structuredClone(current);
  const line =
    'lineId' in op ? sheet.lines.find((l) => l.id === op.lineId) : undefined;
  if (op.version !== ('lineId' in op ? line?.version : sheet.version))
    throw new Error('记录已变化，请刷新核对');
  if (op.type === 'ADD') {
    if (
      actor.role !== 'OUT' ||
      sheet.lines.some((l) => l.status !== 'DRAFT') ||
      !Number.isSafeInteger(op.dueAt)
    )
      throw new Error('仅交出人可在发送前登记未结动作');
    sheet.lines = sheet.lines.filter((l) => l.kind !== 'EMPTY');
    sheet.lines.push({
      id: sheet.id + '-action-' + sheet.version,
      kind: 'ACTION',
      title: note(op.title),
      next: note(op.next),
      dueAt: op.dueAt,
      status: 'DRAFT',
      version: 1,
      owner: actor.personId
    });
  } else if (op.type === 'SEND') {
    if (sheet.outgoing === sheet.incoming)
      throw new Error('同人连续值守需另行核实');
    if (actor.role !== 'OUT' || sheet.lines.some((l) => l.status !== 'DRAFT'))
      throw new Error('只有交出人可发送本人的草稿');
    const required = sheet.lines.filter((l) => l.kind !== 'NOTICE');
    if (
      !sheet.sourceComplete ||
      !required.length ||
      (required.some((l) => l.kind === 'EMPTY') && required.length !== 1)
    )
      throw new Error('请核齐来源和必核项后再交出');
    if (required.some((l) => l.kind === 'SWAP' || l.kind === 'FAULT'))
      throw new Error('请先记录换件复机结果和旧件标签');
    if (required.filter((l) => l.kind === 'CASH').length > 1)
      throw new Error('多个钱箱须分别核对');
    if (
      required.some(
        (l) =>
          ['ITEM', 'CASH', 'PORTION'].includes(l.kind) &&
          (!actor.canHold ||
            (isExternalRepair(l) || isUnmade(l)
              ? l.owner !== actor.personId
              : l.holder !== actor.personId))
      )
    )
      throw new Error('请先核实当前实物保管人');
    for (const row of sheet.lines) {
      if (row.kind === 'CASH') row.outgoingCents = amount(op.outgoingCents);
      row.status = 'SENT';
      row.version++;
    }
  } else if (op.type === 'SIGN') {
    if (
      actor.role !== 'SUPERVISOR' ||
      [sheet.incoming, sheet.outgoing].includes(actor.personId) ||
      sheetStatus(sheet) !== 'SIGNING'
    )
      throw new Error('请由独立管理人在员工接齐后签字');
    if (pendingSignChecks(sheet).length)
      throw new Error('请先登记必核项的复看结果');
    sheet.signedBy = actor.personId;
  } else {
    if (!line || line.kind === 'NOTICE')
      throw new Error('知会或无效事项不可办理');
    switch (op.type) {
      case 'REPORT':
        if (
          actor.role !== 'OUT' ||
          sheet.post !== 'FLOOR' ||
          line.kind !== 'FAULT' ||
          line.status !== 'DRAFT' ||
          line.owner !== actor.personId
        )
          throw new Error('只有本岗交班人可登记本次故障');
        line.fault = note(op.symptom);
        line.kind = 'SWAP';
        line.title = line.id + ' 机位 · 待复机';
        line.next = '故障已登记。更换备用件后核对复机结果和拆下的旧件标签';
        break;
      case 'RESTORE': {
        if (
          actor.role !== 'OUT' ||
          !actor.canHold ||
          sheet.post !== 'FLOOR' ||
          line.kind !== 'SWAP' ||
          line.status !== 'DRAFT' ||
          line.owner !== actor.personId
        )
          throw new Error('请由本岗有保管资格的换件人确认复机');
        const tag = note(op.tag);
        if (sheet.lines.some((l) => l.id === tag))
          throw new Error('本单标签已使用，请核实实物');
        line.kind = 'NOTICE';
        line.title = line.id + ' 机位 · 已恢复营业';
        line.next = note(op.proof) + '。关联旧件 ' + tag + '，去向见旧件记录';
        sheet.lines.push({
          id: tag,
          sourceLineId: line.id,
          title: line.id + ' 换下的旧件 · ' + tag,
          next: '按标签核对实物，接物后登记送修去向',
          kind: 'ITEM',
          dueAt: line.dueAt,
          status: 'DRAFT',
          version: 1,
          owner: actor.personId,
          holder: actor.personId
        });
        break;
      }
      case 'DISPATCH_REPAIR': {
        if (
          actor.role !== 'IN' ||
          !actor.canHold ||
          line.kind !== 'ITEM' ||
          line.status !== 'ACCEPTED' ||
          line.holder !== actor.personId ||
          line.repair
        )
          throw new Error('仅当前接物人可登记一次送修');
        const destination = note(op.destination);
        line.repair = { destination, proof: note(op.proof), dispatchedAt: now };
        delete line.holder;
        line.next = '已交至' + destination + '，待跟进维修结果';
        break;
      }
      case 'REWORK_REPAIR':
      case 'RETURN_REPAIR':
      case 'CLOSE_REPAIR': {
        const repair = line.repair;
        if (
          actor.role !== 'IN' ||
          !actor.canHold ||
          line.owner !== actor.personId ||
          line.kind !== 'ITEM' ||
          line.status !== 'ACCEPTED' ||
          !repair ||
          line.completedAt !== undefined
        )
          throw new Error('请由已接手的旧件跟进人核对送修记录');
        if (op.type === 'RETURN_REPAIR') {
          if (repair.returnedAt !== undefined || line.holder)
            throw new Error('该旧件已经取回');
          repair.returnProof = note(op.proof);
          repair.returnedAt = now;
          line.holder = actor.personId;
          line.next = '已取回，待检测并登记归位位置';
        } else {
          if (repair.returnedAt === undefined || line.holder !== actor.personId)
            throw new Error('请先核物并登记返件');
          if (op.type === 'REWORK_REPAIR') {
            const reason = note(op.reason);
            const destination = note(op.destination);
            const proof = note(op.proof);
            if (proof === repair.proof) throw new Error('请填写新的返修凭据');
            line.repair = { destination, proof, dispatchedAt: now };
            delete line.holder;
            line.next =
              '检测未通过（' + reason + '），已交至' + destination + '返修';
            break;
          }
          repair.inspection = note(op.inspection);
          repair.location = note(op.location);
          line.completedAt = now;
          line.next = '验收通过，已归位至' + repair.location;
          delete line.holder;
        }
        break;
      }
      case 'ACCEPT':
      case 'DISPUTE':
        if (actor.role !== 'IN' || line.status !== 'SENT')
          throw new Error('仅当前接班人可处理待接事项');
        if (op.type === 'DISPUTE') {
          line.reason = note(op.reason);
          line.status = 'DISPUTED';
          break;
        }
        if (['CASH', 'ITEM', 'PORTION'].includes(line.kind)) {
          if (!actor.canHold) throw new Error('没有对应保管资格');
          if (line.kind === 'CASH') {
            const difference =
              amount(op.receivedCents) - amount(line.outgoingCents);
            line.receivedCents = op.receivedCents;
            if (difference !== 0) {
              // Preserve the original count. An accepted box can still have an unresolved discrepancy.
              line.next = '保留双方实点凭据，提请复核差额';
            }
          }
          if (!isExternalRepair(line) && !isUnmade(line))
            line.holder = actor.personId;
        }
        line.owner = actor.personId;
        line.status = 'ACCEPTED';
        break;
      case 'RESEND':
        if (actor.role !== 'OUT' || line.status !== 'DISPUTED')
          throw new Error('只能补充本人被退回的事项');
        line.next = note(op.correction);
        line.status = 'SENT';
        delete line.reason;
        break;
      case 'COMPLETE':
        if (
          actor.role !== 'IN' ||
          line.owner !== actor.personId ||
          line.status !== 'ACCEPTED' ||
          !['ACTION', 'PORTION'].includes(line.kind) ||
          line.completedAt !== undefined
        )
          throw new Error('只能办结本人已接的未结动作');
        note(op.proof);
        line.completedAt = now;
        delete line.holder;
        break;
      default:
        throw new Error('不支持的交接操作');
    }
    line.version++;
  }
  sheet.version++;
  return sheet;
}

/** The outgoing deadline and incoming start can differ on staggered shifts. */
export function reminderStage(
  now: number,
  outgoingDue: number,
  incomingStart: number,
  state: 'DRAFT' | 'SENT' | 'DISPUTED' | 'ACCEPTED',
  urgent: boolean
) {
  if (state === 'ACCEPTED') return 'NONE';
  if (urgent) return 'URGENT';
  if (now >= incomingStart + 30 * 60_000) return 'ESCALATE';
  if (now >= incomingStart + 10 * 60_000) return 'REMIND';
  if (state === 'DRAFT' && now >= outgoingDue) return 'MISSING';
  if (state === 'DRAFT' && now >= outgoingDue - 15 * 60_000) return 'PREPARE';
  return 'NONE';
}

export type HandoverReceipt = {
  operationId: string;
  personId: string;
  acceptedAt: number;
  version: number;
  operation: HandoverOperation;
};
export type HandoverRecord = {
  sheet: HandoverSheet;
  receipts: HandoverReceipt[];
};

export function handoverReceipt(
  record: HandoverRecord,
  actor: HandoverActor,
  operationId: string
) {
  assertHandoverAccess(record.sheet, actor);
  return record.receipts.find(
    (r) => r.operationId === operationId && r.personId === actor.personId
  );
}

// In-memory reference implementation scoped to one sheet. A persistent adapter
// must also serialize concurrent commands and enforce operation uniqueness in storage.
export function recordHandover(
  record: HandoverRecord,
  actor: HandoverActor,
  operationId: string,
  operation: HandoverOperation,
  now: number
): HandoverRecord {
  if (!operationId.trim()) throw new Error('缺少操作号');
  const receipt = handoverReceipt(record, actor, operationId);
  if (receipt) {
    const entries = (op: HandoverOperation) =>
      JSON.stringify(Object.entries(op).sort(([a], [b]) => a.localeCompare(b)));
    if (entries(receipt.operation) !== entries(operation))
      throw new Error('同一操作号不能更换内容');
    return record;
  }
  const sheet = applyHandover(record.sheet, actor, operation, now);
  return {
    sheet,
    receipts: [
      ...record.receipts,
      {
        operationId,
        personId: actor.personId,
        acceptedAt: now,
        version: sheet.version,
        operation: structuredClone(operation)
      }
    ]
  };
}
