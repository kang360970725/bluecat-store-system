import { tierLabel } from './tiers.mjs';
import { Fault } from './duties.mjs';

const field = (key, title, options) => ({
  key,
  title,
  ...(options ? { options } : {})
});
const time = (n) =>
  new Date(n + 28800000).toISOString().slice(0, 16).replace('T', ' ');
const value = (n, unit) =>
  unit === '元' ? (n / 100).toFixed(2) + unit : n + unit;
export function newGap(s, l, by, at, due, urgent) {
  const cash = l.kind === 'CASH',
    unit = cash ? '元' : l.unit;
  const original = urgent?.prior ?? (cash ? l.outgoingCents : l.outQty);
  const compared = urgent?.received ?? (cash ? l.receivedCents : l.inQty);
  const reference = urgent ? undefined : cash ? l.counts.IN.cents : l.expected;
  const basis = urgent ? '应急接管' : cash ? '备用金' : '商品';
  return {
    shift: s.shiftNo,
    at,
    firstDue: due,
    unit,
    original,
    compared,
    basis,
    ...(reference == null ? {} : { reference }),
    status: '待核查',
    source: l.id,
    sourceRef: urgent
      ? '接管实接回执'
      : cash
        ? l.counts.OUT.ref + ' / ' + l.counts.IN.ref
        : l.ref,
    trail: [
      {
        by,
        at,
        shift: s.shiftNo,
        label: basis + '差异登记',
        detail:
          '原记录 ' +
          value(original, unit) +
          ' · 实收 ' +
          value(compared, unit) +
          (reference == null
            ? ''
            : (cash ? ' · 接班实点 ' : ' · 应存 ') + value(reference, unit))
      }
    ]
  };
}
export function traceGap(l, s, by, at, label, detail) {
  if (!l.gap) return;
  l.gap.trail.push({ by, at, shift: s.shiftNo, label, detail });
}
export function gapActions(s, l, a, add) {
  const g = l.gap;
  if (!g || l.completedAt || !['DRAFT', 'ACCEPTED'].includes(l.status)) return;
  const log = (op, now, label, detail) =>
    traceGap(l, s, a.personId, now, label, detail);
  if (
    ['待核查', '退回补证'].includes(g.status) &&
    a.role !== 'SUPERVISOR' &&
    a.personId === l.owner &&
    a.canHold
  ) {
    add(
      'GAP_SUBMIT',
      '提交差异核查',
      [
        field('recount', '复核实点（' + g.unit + '）'),
        field('reason', '差异原因与核对范围'),
        field('proof', '原单、点数或复核凭据'),
        field('proposal', '处理建议，财务处理另走原流程')
      ],
      (op, now) => {
        const cash = g.unit === '元';
        if (!(cash ? /^\d{1,8}(\.\d{1,2})?$/ : /^\d{1,8}$/).test(op.recount))
          throw new Fault(
            400,
            cash ? '复点金额须非负且最多两位小数' : '复盘须填非负整数'
          );
        const [whole, fraction = ''] = op.recount.split('.');
        const n = cash
          ? Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
          : Number(whole);
        g.submittedBy = a.personId;
        g.firstSubmittedAt ??= now;
        g.status = g.valuation?.pending ? '待核单价' : '待审批';
        log(
          op,
          now,
          '提交核查',
          '复点 ' +
            value(n, g.unit) +
            ' · 对实收差 ' +
            value(n - g.compared, g.unit) +
            ' · ' +
            op.reason +
            ' · ' +
            op.proof +
            ' · ' +
            op.proposal
        );
      }
    );
  }
  if (
    g.status !== '待审批' ||
    a.role !== 'SUPERVISOR' ||
    !a.canApprove ||
    [g.submittedBy, l.owner, s.outgoing, s.incoming].includes(a.personId)
  )
    return;
  add(
    'GAP_RETURN',
    '退回差异补证',
    [
      field('reason', '退回原因和补证要求'),
      field('minutes', '补证时限（分钟）')
    ],
    (op, now) => {
      if (!/^[1-9]\d{0,3}$/.test(op.minutes) || Number(op.minutes) > 1440)
        throw new Fault(400, '补证时限应为 1 至 1440 分钟');
      l.dueAt = now + Number(op.minutes) * 60000;
      g.status = '退回补证';
      log(op, now, g.status, op.reason + ' · 截至 ' + time(l.dueAt));
    }
  );
  if (g.tier) {
    add(
      'GAP_LEAD',
      '店长核准差异',
      [field('proof', '独立核对结论及依据')],
      (op, now) => {
        g.lead = a.personId;
        g.status = g.tier.level === 1 ? '待关联处理单' : '待督导审批';
        l.dueAt = now + g.policy.final * 60000;
        log(op, now, '店长核准', op.proof);
      }
    );
    return;
  }
  add(
    'GAP_APPROVE',
    '通过差异核查',
    [
      field('proof', '审批依据与独立复核结论'),
      field('ref', '原处理单或核销依据编号（仅关联）')
    ],
    (op, now) => {
      g.status = '审批通过';
      l.completedAt = now;
      g.approvedBy = a.personId;
      // An already resolved carry-in remains visible without requiring fictitious acceptance.
      if (l.status === 'DRAFT') l.kind = 'NOTICE';
      log(op, now, g.status, op.proof + ' · ' + op.ref);
    }
  );
}
export function gapDisplay(l, s, a) {
  const g = l.gap;
  if (!g) return;
  l.progress = g.status;
  l.title = l.title.replace('差异待核', '差异');
  l.display.push(
    '第 ' +
      (g.shift + 1) +
      ' 轮 · ' +
      g.source +
      ' · ' +
      g.status +
      ' · 原限 ' +
      time(g.firstDue)
  );
  if (
    a.role === 'IN' &&
    s.lines.find((row) => row.id === g.source)?.status !== 'ACCEPTED'
  ) {
    l.next = '先独立实点，本班实接后可核对历史差异';
    delete l.gap;
    return;
  }
  if (g.tier) {
    l.display.push(tierLabel(g));
    if (g.valuation?.pending) l.display.push('待财务核价，暂不可审批');
    else if (g.valuation?.price)
      l.display.push(
        '核价 V' +
          g.valuation.version +
          ' · ' +
          value(g.valuation.price, '元') +
          '/' +
          g.unit +
          ' · 差异金额 ' +
          value(g.valuation.cents, '元')
      );
    if (a.role !== 'SUPERVISOR' && g.valuation) delete g.valuation.proof;
    if (a.role !== 'SUPERVISOR') {
      delete g.form;
      delete g.dispute;
      if (g.valuation) delete g.valuation.document;
      delete g.receipt;
      for (const step of g.trail)
        if (step.by === '验收财务' || step.by === '区域督导')
          step.detail = '管理端留档';
    }
  }
  l.display.push(
    '来源 ' + g.sourceRef,
    ...g.trail.map(
      (t) =>
        time(t.at) +
        ' · 第 ' +
        (t.shift + 1) +
        ' 轮 · ' +
        t.by +
        ' ' +
        t.label +
        ' · ' +
        t.detail
    )
  );
  if (g.status === '待审批' && a.role === 'SUPERVISOR' && !a.canApprove)
    l.display.push('需另授收银差异审批权限');
}
