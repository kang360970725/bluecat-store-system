import { valueGap } from './valuation.mjs';
import { classify, tierPolicy } from './tiers.mjs';
import { activePolicy, defaults } from './policies.mjs';
import { newGap, traceGap } from './discrepancies.mjs';
import { Fault, verifyDuty, currentStore } from './duties.mjs';
import { audit, lead } from './alerts.mjs';
const field = (key, title, options) => ({
  key,
  title,
  ...(options ? { options } : {})
});
const proof = field('proof', '核实依据');
const duration = field('minutes', '下次回查前的分钟数');
const names = { FLOOR: '外场', CASHIER: '收银', BAR: '吧员' };
const label = {
  OPEN: '待指定接管人',
  ASSIGNED: '待本人实接',
  REVIEW: '督导待核',
  RETURNED: '退回补证',
  CLOSED: '已复核'
};
const isActive = (x) => x && x.status !== 'CLOSED';
export const suspended = (round) => !!isActive(round.control);
const eligible = (d, now) =>
  d?.enabled &&
  d.onDuty &&
  d.canHold &&
  +d.validFrom <= now &&
  (!d.validUntil || +d.validUntil > now);
const roleKey = (role) => (role === 'OUT' ? 'outgoing' : 'incoming');
const fail = (msg) => {
  throw new Fault(409, msg);
};
function deadline(op, now) {
  if (!/^[1-9]\d{0,3}$/.test(op.minutes) || +op.minutes > 1440)
    throw new Fault(400, '回查时间应为 1 到 1440 分钟');
  return now + Number(op.minutes) * 60000;
}
async function custody(tx, c, post) {
  const round = c.latest[post];
  const lines = await tx.line.findMany({
    where: { roundId: round.id },
    orderBy: { id: 'asc' }
  });
  // The bar portion remains authoritative while its holder works on the floor.
  if (post === 'FLOOR') {
    const portions = await tx.line.findMany({
      where: { roundId: c.latest.BAR.id, kind: 'NOTICE' },
      orderBy: { id: 'asc' }
    });
    lines.push(...portions.filter((l) => l.details.delivery));
  }
  return lines.filter(
    (l) =>
      !l.details.completedAt &&
      !l.details.managerOnly &&
      (post !== 'BAR' || l.kind !== 'NOTICE')
  );
}
export async function recoveries(tx, c) {
  const result = [];
  const manager = c.actor.role === 'SUPERVISOR',
    auditor = c.actor.role === 'AUDITOR';
  for (const [post, round] of Object.entries(c.latest)) {
    if (
      round.fieldVersion < 2 ||
      (!manager && !auditor && c.actor.post !== post)
    )
      continue;
    const control = round.control;
    const active = isActive(control);
    if (
      !manager &&
      !auditor &&
      (!active || control.candidate !== c.actor.personId)
    )
      continue;
    const id = 'T-' + post + '-' + round.shiftNo;
    const duties = await tx.duty.findMany({
      where: { post, storeId: currentStore() }
    });
    const can = (name) =>
      eligible(
        duties.find((d) => d.personId === name),
        c.now
      );
    const lines = await custody(tx, c, post);
    const unavailable = [round.outgoing, round.incoming].filter((n) => !can(n));
    const risky = lines.filter((l) => l.holder && !can(l.holder));
    const risk = risky.length > 0 || !!(active && control.urgent);
    const warnings = unavailable.map((n) => n + ' 离岗、失权或未到岗');
    const actions = [];
    const add = (type, label, fields) =>
      actions.push({ type, label, version: round.version, lineId: id, fields });
    const candidates = duties
      .filter(
        (d) =>
          eligible(d, c.now) &&
          ![round.incoming, round.outgoing, control?.original].includes(
            d.personId
          )
      )
      .map((x) => x.personId);
    if (manager) {
      if (!active) {
        for (const role of ['OUT', 'IN']) {
          const person = round[roleKey(role)];
          add(
            role === 'IN' ? 'T_IN' : 'T_OUT',
            role === 'IN' ? '接班人异常' : '交班人异常',
            [
              field(
                'reason',
                '异常类型 · ' + person,
                role === 'IN'
                  ? ['无人接班', '人员失权', '紧急钱物异常']
                  : ['人员失权', '紧急钱物异常', '人员离岗']
              ),
              field('measure', '异常点位、最后去向与临时措施'),
              duration
            ]
          );
        }
      } else {
        if (
          candidates.length &&
          (!control.receivedAt || !can(control.candidate))
        )
          add('T_ASSIGN', control.candidate ? '重新指派' : '指定接管人', [
            field('candidate', '有资格的在岗人员', candidates),
            proof
          ]);
        add('T_NOTE', '更新现场处置', [
          field('measure', '处置进展及当前去向'),
          duration
        ]);
      }
    }
    const person = active
      ? control.receivedAt
        ? control.candidate
        : control.original
      : null;
    const held = lines.filter((l) => l.holder === person);
    if (!manager && !auditor && can(c.actor.personId)) {
      if (control.status === 'ASSIGNED')
        add('T_TAKE', '本人实接岗位与在手物', [
          proof,
          ...held.map((l) =>
            field(
              'take_' + l.id,
              l.kind === 'CASH'
                ? '备用金实际接收金额（元）'
                : l.kind === 'BAG'
                  ? '核实封签编号'
                  : l.id +
                    ' · ' +
                    l.details.title +
                    (round.fieldVersion >= 3 &&
                    l.kind === 'STOCK' &&
                    (l.details.inQty ?? l.details.outQty) != null
                      ? ' 实接数量（' + l.details.unit + '）'
                      : ' 实接凭据')
            )
          )
        ]);
      if (control.status === 'RETURNED')
        add('T_SUPPLY', '补充接管凭据', [proof]);
    }
    if (auditor && control?.status === 'REVIEW') {
      if (can(control.candidate))
        add('T_PASS', '督导确认接管', [
          field('visit', '核验方式', ['本人到场']),
          proof
        ]);
      add('T_RETURN', '退回补证', [proof, duration]);
    }
    const title = names[post] + ' · 第 ' + (round.shiftNo + 1) + ' 轮';
    const last = control?.receivedAt ? control.candidate : control?.original;
    const trail = c.events
      .filter((e) => e.item === id)
      .map((e) => ({
        at: +e.acceptedAt,
        by: e.personId,
        label: e.snapshot.label,
        detail: e.snapshot.detail
      }));
    result.push({
      id,
      post,
      shift: round.shiftNo,
      title,
      kind: 'FIELD',
      progress: active
        ? label[control.status]
        : risk
          ? '紧急钱物异常'
          : warnings.length
            ? '需协调'
            : (label[control?.status] ?? '正常'),
      status: control?.status,
      active: !!active,
      risk,
      warnings,
      owner: last ?? round.outgoing,
      dueAt: control?.dueAt,
      coordinator: control?.coordinator,
      original: control?.original,
      candidate: control?.candidate,
      role: control?.role,
      trail,
      actions,
      display: [
        ...warnings,
        ...(active
          ? [
              '回查 ' +
                new Date(control.dueAt + 28800000)
                  .toISOString()
                  .slice(5, 16)
                  .replace('T', ' ')
            ]
          : []),
        ...lines
          .filter((l) => l.holder && (manager || auditor || l.holder === last))
          .map(
            (l) => l.id + ' · ' + l.details.title + ' · 最后保管 ' + l.holder
          )
      ],
      next: control
        ? (control.feedback ? '督导意见 ' + control.feedback + ' · ' : '') +
          (control.discrepancy ? '实接存在差异，另行核实 · ' : '') +
          control.reason +
          ' · ' +
          control.measure +
          ' · 协调 ' +
          control.coordinator +
          (control.candidate ? ' · 拟接 ' + control.candidate : '')
        : '交班 ' + round.outgoing + ' → 接班 ' + round.incoming,
      lastHolder: held.map((l) => l.id),
      missing: unavailable,
      // A repeated loss after reinstatement must not match a resolved alert.
      cycle: duties.reduce(
        (v, d) => v + d.revision,
        control?.cycle ?? round.version
      ),
      unrouted: active && !candidates.length && !can(control.candidate)
    });
  }
  return result;
}
export function recoveryAlerts(rows, now) {
  const result = [];
  for (const r of rows) {
    const add = (level, recipient) =>
      result.push({
        item: r.id,
        cycle: r.cycle,
        level,
        recipient,
        dueAt: new Date(r.dueAt ?? now)
      });
    if (r.risk) {
      add('URGENT', lead);
      add('URGENT', audit);
    } else if (r.active || r.missing.length) {
      add('LEAD', lead);
      if (r.status === 'REVIEW' || r.dueAt < now) add('SUPERVISOR', audit);
    }
  }
  return result;
}
async function receive(tx, c, round, x, op) {
  const old = x.original;
  const lines = await custody(tx, c, round.post);
  const courier = [];
  for (const l of lines) {
    if (l.owner !== old && l.holder !== old) continue;
    const d = l.details;
    const data = { version: { increment: 1 }, details: d };
    if (l.owner === old) {
      data.owner = c.actor.personId;
      traceGap(
        d,
        round,
        c.actor.personId,
        c.now,
        '管理接管',
        '接替 ' + old + ' 跟进'
      );
    }
    if (l.holder === old) {
      const evidence = op['take_' + l.id];
      if (!evidence) fail('请逐项核实在手物');
      if (l.kind === 'BAG' && evidence !== d.seal) fail('封签不符，请核实实物');
      const stock =
        round.fieldVersion >= 3 &&
        l.kind === 'STOCK' &&
        (d.inQty ?? d.outQty) != null;
      if (l.kind === 'CASH' || stock) {
        if (
          stock
            ? !/^\d{1,8}$/.test(evidence)
            : !/^\d{1,8}(\.\d{1,2})?$/.test(evidence)
        )
          fail(stock ? '请如实填写实接数量' : '请如实填写实接金额');
        const [whole, fraction = ''] = evidence.split('.');
        const received = stock
          ? Number(whole)
          : Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
        const prior =
          d.lastTake ??
          (stock
            ? (d.inQty ?? d.outQty)
            : (d.receivedCents ?? d.outgoingCents ?? d.counts?.OUT?.cents));
        if (round.fieldVersion >= 3) d.lastTake = received;
        if (prior !== undefined && received !== prior) {
          x.discrepancy = true;
          const gap = newGap(
            round,
            { ...d, id: l.id, kind: l.kind },
            c.actor.personId,
            c.now,
            x.dueAt,
            { prior, received }
          );
          if (round.fieldVersion >= 4)
            gap.tier = classify(gap, tierPolicy(c.events));
          if (round.fieldVersion >= 5)
            valueGap(
              gap,
              c.events.filter((e) => e.item === 'PRICE-' + gap.source).at(-1)
                ?.snapshot
            );
          await tx.line.create({
            data: {
              roundId: round.id,
              id:
                'GAP-' +
                (round.fieldVersion >= 3
                  ? round.shiftNo + '-' + round.version + '-' + l.id
                  : round.version),
              kind: 'ACTION',
              status:
                l.status === 'DRAFT'
                  ? 'DRAFT'
                  : l.status === 'ACCEPTED'
                    ? 'ACCEPTED'
                    : 'SENT',
              owner: c.actor.personId,
              version: 1,
              details: {
                edition: 2,
                title: '应急实接差异待核 · ' + d.title,
                ...(round.fieldVersion >= 3
                  ? {
                      origin: round.id,
                      gap: {
                        ...gap,
                        policy: activePolicy(c.events)
                      }
                    }
                  : {}),
                sourceLineId: l.id,
                dueAt: x.dueAt,
                next: stock
                  ? '应急实接减原记录 ' +
                    (received - prior) +
                    d.unit +
                    '，仅核验凭据，不改账'
                  : '应急实接减原记录 ¥' +
                    ((received - prior) / 100).toFixed(2) +
                    '，仅核验凭据，不改账'
              }
            }
          });
        }
        if (l.kind === 'CASH' && l.status === 'DRAFT') {
          delete d.counts;
          d.checked = false;
        }
      }
      if (l.kind === 'STOCK' && l.status === 'DRAFT') {
        delete d.outQty;
        d.checked = false;
      }
      data.holder = c.actor.personId;
    }
    if (l.roundId !== round.id) {
      courier.push(l.id);
      await tx.round.update({
        where: { id: l.roundId },
        data: { version: { increment: 1 } }
      });
    }
    await tx.line.update({
      where: {
        roundId_id: { roundId: l.roundId, id: l.id },
        version: l.version
      },
      data
    });
  }
  return courier;
}
export async function recordRecovery(tx, c, row, op) {
  const round = c.latest[row.post],
    now = c.now;
  const actor = c.actor.personId;
  let x = structuredClone(round.control ?? {}),
    change = {},
    courier = [];
  switch (op.type) {
    case 'T_OUT':
    case 'T_IN': {
      const role = op.type === 'T_OUT' ? 'OUT' : 'IN';
      x = {
        status: 'OPEN',
        policy: activePolicy(c.events),
        role,
        original: round[roleKey(role)],
        reason: op.reason,
        measure: op.measure,
        coordinator: actor,
        openedAt: now,
        dueAt: deadline(op, now),
        urgent: row.risk || op.reason === '紧急钱物异常'
      };
      x.firstDue = x.dueAt;
      break;
    }
    case 'T_ASSIGN': {
      const grant = await verifyDuty(
        tx,
        {
          storeId: currentStore(),
          post: row.post,
          personId: op.candidate,
          role: x.role
        },
        true
      );
      if (!grant.canHold) fail('接管资格已失效');
      if (x.receivedAt) {
        x.original = x.candidate;
        delete x.receivedAt;
      }
      x.status = 'ASSIGNED';
      x.candidate = op.candidate;
      // Assignment opens the replacement session. Custody stays on the original lines.
      change[roleKey(x.role)] = op.candidate;
      break;
    }
    case 'T_NOTE':
      x.measure = op.measure;
      x.dueAt = deadline(op, now);
      break;
    case 'T_TAKE':
      if (!c.actor.canHold || x.candidate !== actor)
        fail('须由有权接管人本人实接');
      courier = await receive(tx, c, round, x, op);
      x.status = 'REVIEW';
      x.receivedAt = now;
      x.dueAt = now + (x.policy ?? defaults).final * 60000;
      break;
    case 'T_RETURN':
      x.status = 'RETURNED';
      x.feedback = op.proof;
      x.dueAt = deadline(op, now);
      break;
    case 'T_SUPPLY':
      x.status = 'REVIEW';
      x.dueAt = now + (x.policy ?? defaults).final * 60000;
      break;
    case 'T_PASS':
      if ([x.candidate, x.original, x.coordinator].includes(actor))
        fail('督导须独立复核');
      if (
        !(
          await verifyDuty(
            tx,
            {
              storeId: currentStore(),
              post: row.post,
              personId: x.candidate,
              role: x.role
            },
            true
          )
        ).canHold
      )
        fail('接管资格已失效');
      x.status = 'CLOSED';
      x.reviewer = actor;
      x.closedAt = now;
      break;
    default:
      fail('无效接管动作');
  }
  x.cycle = round.version + 1;
  await tx.round.update({
    where: { id: round.id, version: round.version },
    data: { ...change, control: x, version: { increment: 1 } }
  });
  c.latest[row.post] = {
    ...round,
    ...change,
    control: x,
    version: round.version + 1
  };
  return {
    status: x.status,
    dueAt: x.dueAt,
    original: x.original,
    candidate: x.candidate ?? null,
    rule: x.policy?.revision ?? 0,
    label: row.actions.find((a) => a.type === op.type).label,
    detail: [op.reason, op.candidate, op.measure, op.proof]
      .filter(Boolean)
      .join(' · '),
    courier,
    holder: actor,
    at: now
  };
}
