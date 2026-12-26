import { suspended } from './recovery.mjs';
import { Fault } from './duties.mjs';
const field = (key, title) => ({ key, title });
const proof = field('proof', '现场交接依据');
const destination = field('target', '核对送达机号');
const positions = {
  OFFER: '已出品待实取',
  ONWAY: '外场配送中',
  HAND: '递送待接班',
  RETURN: '待吧员实收退回',
  BACK: '退回待处理',
  DONE: '已送达',
  WITHDRAW: '已撤回通知'
};
const fail = (msg) => {
  throw new Fault(400, msg);
};
const clock = (n) =>
  new Date(n + 28800000).toISOString().slice(5, 16).replace('T', ' ');

// The canonical portion remains on its bar round. A notice follows that
// round across shifts without asking the bar to receive a cup held elsewhere.
export async function deliveryQueue(tx, c) {
  const { actor, latest, events } = c;
  if (
    !['FLOOR', 'BAR'].includes(actor.post) ||
    suspended(latest.BAR) ||
    suspended(latest.FLOOR)
  )
    return [];
  const bar = latest.BAR;
  const rows = await tx.line.findMany({
    where: { roundId: bar.id },
    orderBy: { id: 'asc' }
  });
  const result = [];
  for (const row of rows) {
    const l = row.details;
    if (l.edition !== 2 || !l.target || l.completedAt) continue;
    const state = l.delivery;
    const isBar = actor.post === 'BAR';
    const mine = row.holder === actor.personId;
    const barActive =
      (actor.role === 'OUT' && row.status === 'DRAFT') ||
      (actor.role === 'IN' && row.status === 'ACCEPTED');

    const canProduce =
      isBar &&
      barActive &&
      mine &&
      !l.paused &&
      l.stage === '已做好' &&
      !l.returned;
    if (!state && !canProduce) continue;
    if (!isBar && !state) continue;
    const id = 'D-' + row.id,
      actions = [];
    function add(type, label, fields) {
      if (actor.canHold)
        actions.push({ type, label, lineId: id, version: row.version, fields });
    }
    if (!state && canProduce)
      add('D_OFFER', '出品并通知外场', [
        field('place', '取餐位置'),
        field('proof', '核对原单、规格与出品依据')
      ]);
    if (state === 'OFFER') {
      if (isBar && mine) add('D_WITHDRAW', '撤回取餐通知', [proof]);
      if (!isBar && !l.paused)
        add('D_TAKE', '确认实取', [
          field('portion', '核对份次号，如 027-2'),
          destination,
          proof
        ]);
    }
    if (!isBar && mine && state === 'ONWAY') {
      if (!l.paused) {
        add('D_MOVE', '核实换位', [
          field('target', '新机号'),
          field('proof', '核对顾客和原单依据')
        ]);
        add('D_DELIVER', '确认实际送达', [
          destination,
          field('proof', '实际交付凭据')
        ]);
      }
      add('D_RETURN', '发起异常退回', [
        field('reason', '异常原因及实物状态'),
        field('place', '退回交接地点')
      ]);
      if (actor.role === 'OUT')
        add('D_HAND', '交给接班外场', [field('proof', '交接位置与依据')]);
    }
    if (state === 'HAND' && !isBar) {
      if (mine) add('D_CANCEL_HAND', '撤销交班申请', [proof]);
      if (actor.role === 'IN' && actor.personId === l.to)
        add('D_ACCEPT', '本人接手配送', [destination, proof]);
    }
    if (isBar && state === 'RETURN') {
      const remaining = rows.filter((x) => x.kind !== 'NOTICE');
      const receiver =
        row.status === 'ACCEPTED' ||
        remaining.every((x) => x.status === 'ACCEPTED')
          ? bar.incoming
          : bar.outgoing;
      if (actor.personId === receiver)
        add('D_RECEIVE', '确认收到退回实物', [
          field('portion', '实收份次号'),
          field('proof', '实收状态与处置依据')
        ]);
    }
    const history = events.filter((e) => e.item === id);
    const visible = history
      .slice(-5)
      .map(
        (e) =>
          clock(+e.acceptedAt) +
          ' ' +
          e.personId +
          ' · ' +
          e.snapshot.label +
          ' · ' +
          e.snapshot.detail
      );
    result.push({
      id,
      title: '跨岗 · ' + row.id + ' · ' + l.target,
      kind: 'FIELD',
      progress: positions[state] ?? '待出品通知',
      status: state ?? 'READY',
      next:
        (l.spec ?? '原单规格') +
        ' · ' +
        (l.paused ? '暂停交付 · ' : '') +
        (l.deliveryNote ?? l.next),
      owner: row.owner,
      holder: row.holder,
      dueAt: l.dueAt,
      display: [
        '原期限 ' + clock(l.dueAt) + (l.to ? ' · 待接 ' + l.to : ''),
        ...visible
      ],
      actions
    });
  }
  return result;
}
export async function recordDelivery(tx, c, card, op) {
  const { actor, latest, now } = c;
  const bar = latest.BAR;
  const key = { roundId: bar.id, id: card.id.slice(2) };
  const row = await tx.line.findUniqueOrThrow({ where: { roundId_id: key } });
  const l = row.details;
  let { owner, holder, kind, status } = row;
  if (op.portion && op.portion !== row.id) fail('实际份次不匹配，请核对原杯');
  if (op.target && op.type !== 'D_MOVE' && op.target !== l.target)
    fail('机号不匹配，请核对最新位置');
  const label = card.actions.find((a) => a.type === op.type).label;
  const detail = [op.reason, op.place, op.target, op.proof]
    .filter(Boolean)
    .join(' · ');
  switch (op.type) {
    case 'D_OFFER':
      l.delivery = 'OFFER';
      l.readyAt = now;
      l.pickup = op.place;
      break;
    case 'D_WITHDRAW':
      delete l.delivery;
      delete l.pickup;
      break;
    case 'D_TAKE':
      l.delivery = 'ONWAY';
      l.pickedAt = now;
      l.stage = '已取待送';
      owner = holder = actor.personId;
      kind = 'NOTICE';
      break;
    case 'D_MOVE':
      if (!/^[A-Z]\d{2,4}$/.test(op.target) || op.target === l.target)
        fail('须核实不同的新机号');
      l.target = op.target;
      break;
    case 'D_HAND':
      l.delivery = 'HAND';
      l.to = latest.FLOOR.incoming;
      break;
    case 'D_CANCEL_HAND':
      delete l.to;
      l.delivery = 'ONWAY';
      break;
    case 'D_ACCEPT':
      owner = holder = actor.personId;
      delete l.to;
      l.delivery = 'ONWAY';
      break;
    case 'D_RETURN':
      l.delivery = 'RETURN';
      l.returnReason = op.reason;
      break;
    case 'D_RECEIVE':
      delete l.delivery;
      l.returned = true;
      l.paused = true;
      l.stage = '已做好';
      l.returnedAt = now;
      owner = holder = actor.personId;
      kind = 'PORTION';
      status =
        actor.role === 'IN'
          ? 'ACCEPTED'
          : (await tx.line.count({
                where: {
                  roundId: bar.id,
                  kind: { not: 'NOTICE' },
                  status: 'DRAFT'
                }
              }))
            ? 'DRAFT'
            : 'SENT';
      break;
    case 'D_DELIVER':
      delete l.delivery;
      l.completedAt = now;
      holder = null;
      break;
    default:
      fail('未知配送动作');
  }
  const state =
    l.delivery ?? (l.completedAt ? 'DONE' : l.returned ? 'BACK' : 'WITHDRAW');
  const message = positions[state] + ' · ' + l.target + ' · ' + detail;
  if (l.delivery) l.deliveryNote = message;
  else delete l.deliveryNote;
  l.next = message;
  await tx.line.update({
    where: { roundId_id: key, version: op.version },
    data: { details: l, owner, holder, kind, status, version: { increment: 1 } }
  });
  await tx.round.update({
    where: { id: bar.id, version: bar.version },
    data: { version: { increment: 1 } }
  });
  return {
    label,
    detail,
    state,
    owner,
    holder,
    target: l.target,
    barRound: bar.id,
    floorRound: latest.FLOOR.id,
    at: now
  };
}
export async function guardCourier(tx, rootId, incoming) {
  const log = await tx.workEvent.findMany({
    where: {
      rootId,
      OR: [{ item: { startsWith: 'D-' } }, { item: { startsWith: 'T-FLOOR-' } }]
    },
    orderBy: [{ acceptedAt: 'desc' }, { version: 'desc' }]
  });
  const seen = new Set();
  for (const e of log) {
    if (e.item.startsWith('T-')) {
      for (const id of e.snapshot.courier ?? []) {
        const item = 'D-' + id;
        if (!seen.has(item) && e.snapshot.holder !== incoming)
          throw new Fault(409, '请先交接在手配送');
        seen.add(item);
      }
      continue;
    }
    if (seen.has(e.item)) continue;
    seen.add(e.item);
    if (
      ['HAND', 'ONWAY', 'RETURN'].includes(e.snapshot.state) &&
      e.snapshot.holder !== incoming
    )
      throw new Fault(409, '仍有外场配送在手，请先实际交接、送达或由吧员收回');
  }
}
