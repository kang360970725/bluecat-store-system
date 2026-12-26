import { catalog, valueGap, receiptValue, activePrice } from './valuation.mjs';
import { Fault } from './duties.mjs';
import {
  tierPolicy,
  tierLabel,
  formatDelta,
  newRules,
  cents
} from './tiers.mjs';
import { traceGap } from './discrepancies.mjs';
import { suspended } from './recovery.mjs';

const err = (message, status = 409) => {
  throw new Fault(status, message);
};
export const requiredText = (s, length = 200) => {
  if (typeof s !== 'string' || !s.trim() || s !== s.trim() || s.length > length)
    err('请完整填写依据并核对长度', 400);
  return s;
};
const codeOf = (x) => {
  const ref = requiredText(x, 40).normalize('NFKC').toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(ref))
    err('单号请用 3–40 位字母、数字、短横或下划线', 400);
  return ref;
};
export function changeTier(c, op) {
  if (c.actor.role !== 'ADMIN' || op.type !== 'TIERS' || op.lineId !== 'TIERS')
    err('仅验收管理员可配置', 403);
  const prev = tierPolicy(c.events);
  if (prev.version !== op.version) err('配置已变化，请刷新');
  const rule = newRules(op, prev);
  return { label: '更新审批配置', detail: requiredText(op.reason), rule };
}
const isReview = (s) => ['待督导审批', '待财务终审'].includes(s);
const duties = {
  待核单价: ['FINANCE', 'link'],
  调处待复核: ['AUDITOR', 'audit'],
  待补正回执: ['FINANCE', 'link'],
  待解除错单: ['FINANCE', 'link'],
  异常回执: ['FINANCE', 'link'],
  待督导审批: ['AUDITOR', 'audit'],
  待财务终审: ['FINANCE', 'finance'],
  待关联处理单: ['FINANCE', 'link'],
  待财务回执: ['FINANCE', 'link']
};
const seq = (c, item) =>
  c.events.filter((e) => e.item === item).at(-1)?.version ?? 0;
export async function financeBoard(tx, c) {
  const rule = tierPolicy(c.events);
  if (c.actor.role === 'ADMIN') {
    const grant = await tx.duty.findUniqueOrThrow({
      where: {
        storeId_post_personId: {
          storeId: c.actor.storeId,
          personId: '值班经理',
          post: 'CASHIER'
        }
      }
    });
    return {
      rule,
      lead: grant.canApprove,
      modern: c.latest.CASHIER.fieldVersion >= 5,
      catalog: catalog(c.events, c.now),
      grantRevision: grant.revision,
      history: c.events
        .filter((e) => e.item === 'TIERS')
        .map((e) => ({ by: e.personId, at: +e.acceptedAt, ...e.snapshot }))
        .reverse()
    };
  }
  const finance = c.actor.role === 'FINANCE';
  const r = c.latest.CASHIER;
  const items = [];
  const forms =
    finance && rule.link
      ? await tx.financeForm.findMany({
          where: { rootId: c.rootId },
          orderBy: { createdAt: 'desc' }
        })
      : [];
  if (r.fieldVersion >= 6 && forms.length) {
    // Reconstruct each plan against the association in force at that event.
    const byCode = new Map(forms.map((form) => [form.code, form]));
    const linked = new Map();
    for (const e of c.events) {
      if (!e.item.startsWith('F-')) continue;
      if (e.operation.type === 'LINK')
        linked.set(e.item, codeOf(e.operation.code));
      const form = byCode.get(linked.get(e.item));
      if (
        form &&
        ['PROPOSE', 'RETURN_PLAN', 'ACCEPT_PLAN', 'VOID'].includes(
          e.operation.type
        )
      ) {
        (form.adjustments ??= []).push({
          at: +e.acceptedAt,
          by: e.personId,
          label: e.snapshot.label,
          detail: e.snapshot.detail
        });
      }
      if (e.operation.type === 'VOID') linked.delete(e.item);
    }
  }
  for (const l of await tx.line.findMany({
    where: { roundId: r.id, kind: 'ACTION' }
  })) {
    const g = l.details.gap;
    if (!g?.tier || l.details.completedAt) continue;
    const need = duties[g.status];
    if (!need || need[0] !== c.actor.role || !rule[need[1]]) continue;
    const id = 'F-' + l.id;
    const blocked = suspended(r) || !['ACCEPTED', 'DRAFT'].includes(l.status);
    items.push({
      id,
      title: l.details.title.replace('待核', ''),
      status: g.status,
      owner: l.owner,
      due: l.details.dueAt,
      version: seq(c, id),
      lineVersion: l.version,
      round: r.id,
      tier: tierLabel(g),
      amount: formatDelta(g),
      valuation: receiptValue(g),
      price: g.valuation?.pending
        ? activePrice(
            c.events.filter((e) => e.item === 'PRICE-' + g.source).at(-1)
              ?.snapshot,
            c.now
          )
        : undefined,
      exception: g.exception,
      dispute: g.dispute,
      unit: g.unit,
      blocked,
      history: g.trail,
      form: g.form,
      source: g.sourceRef,
      compare: l.details.next
    });
  }
  const alerts = await tx.alert.findMany({
    where: {
      rootId: c.rootId,
      recipient: c.actor.personId,
      item: { startsWith: 'G-' },
      resolvedAt: null
    }
  });
  const attempts =
    finance && rule.link
      ? await tx.reconciliation.findMany({
          where: { rootId: c.rootId },
          orderBy: { createdAt: 'desc' }
        })
      : [];
  return { rule, items, forms, alerts, attempts, modern: r.fieldVersion >= 5 };
}
export async function financeAction(tx, c, op, operationId) {
  const rule = tierPolicy(c.events),
    r = c.latest.CASHIER;
  if (
    op.ruleVersion !== rule.version ||
    op.round !== r.id ||
    suspended(r) ||
    op.version !== seq(c, op.lineId)
  )
    err('授权、班次或审批记录变化，请刷新');
  const id = op.lineId.slice(2);
  const where = { roundId_id: { roundId: r.id, id } };
  const l = await tx.line.findUnique({ where });
  const g = l?.details.gap,
    need = duties[g?.status],
    who = c.actor.personId;
  if (
    !g?.tier ||
    !need ||
    c.actor.role !== need[0] ||
    !rule[need[1]] ||
    [g.submittedBy, g.lead, l.owner, r.incoming, r.outgoing].includes(who)
  )
    err('不具备当前环节权限', 403);
  if (
    l.version !== op.lineVersion ||
    !['ACCEPTED', 'DRAFT'].includes(l.status) ||
    l.details.completedAt
  )
    err('需先接手或刷新差异');
  const proof = requiredText(op.proof);
  let label,
    detail = proof;
  const data = { details: l.details, version: { increment: 1 } };
  if (g.status === '待核单价' && op.type === 'VALUE') {
    const p = c.events
      .filter((e) => e.item === 'PRICE-' + g.source)
      .at(-1)?.snapshot;
    if (
      !activePrice(p, c.now) ||
      p.version !== op.priceVersion ||
      !g.valuation?.pending
    )
      err('请刷新确认当前商品价目');
    valueGap(g, p, c.now);
    if (g.valuation.pending) err('核价超出限额，请核实数量和单价');
    g.status = '待审批';
    label = '补录单价';
    detail = receiptValue(g) + ' · ' + proof;
  } else if (
    r.fieldVersion >= 6 &&
    op.type === 'PROPOSE' &&
    g.status === '异常回执'
  ) {
    if (
      !['补正回执', '解除错单'].includes(op.plan) ||
      !['录入有误', '原单选错', '外部退回', '未收回执', '其他'].includes(
        op.cause
      )
    )
      err('请选择原因和调处方案', 400);
    g.dispute = {
      cause: op.cause,
      plan: op.plan,
      by: who,
      code: g.form,
      reason: g.exception,
      proof
    };
    g.status = '调处待复核';
    label = '提交调处';
    detail = [g.form, g.exception, op.cause, op.plan, proof].join(' · ');
  } else if (r.fieldVersion >= 6 && g.status === '调处待复核') {
    const d = g.dispute;
    if (
      !d ||
      d.by === who ||
      g.form !== d.code ||
      !['ACCEPT_PLAN', 'RETURN_PLAN'].includes(op.type)
    )
      err('调处方案已变化，请重新核实');
    const accepted = op.type === 'ACCEPT_PLAN';
    g.status = accepted
      ? d.plan === '补正回执'
        ? '待补正回执'
        : '待解除错单'
      : '异常回执';
    label = accepted ? '督导核准调处' : '督导退回调处';
    detail = [g.form, d.plan, proof].join(' · ');
    if (accepted) d.approvedBy = who;
  } else if (isReview(g.status)) {
    const audit = c.actor.role === 'AUDITOR';
    if (!g.lead || g.tier.level < (audit ? 2 : 3) || (!audit && !g.audit))
      err('前序审批未齐');
    if (op.type === 'BACK') {
      label = audit ? '督导退回' : '财务退回';
      g.status = '退回补证';
      delete g.lead;
      delete g.audit;
      delete g.finance;
    } else if (op.type === 'PASS') {
      label = audit ? '督导核准' : '财务终审通过';
      if (audit) g.audit = who;
      else g.finance = who;
      g.status = audit && g.tier.level === 3 ? '待财务终审' : '待关联处理单';
    } else err('请按顺序办理');
  } else if (g.status === '待关联处理单' && op.type === 'LINK') {
    if (
      !g.lead ||
      (g.tier.level >= 2 && !g.audit) ||
      (g.tier.level === 3 && !g.finance)
    )
      err('审批未齐');
    const code = codeOf(op.code);
    if (g.form || op.unit !== g.unit) err('请核对处理单与差异单位');
    const delta =
      g.unit === '元'
        ? cents(op.delta, true)
        : typeof op.delta === 'string' && /^-?\d{1,8}$/.test(op.delta)
          ? Number(op.delta)
          : null;
    if (
      r.fieldVersion >= 5 &&
      (!g.valuation ||
        g.valuation.pending ||
        cents(op.amount, true) !== g.valuation.cents)
    )
      err('原单金额与冻结计价不符');
    if (delta !== g.tier.delta) err('处理单方向或数值与原差异不符');
    if (
      await tx.financeForm.findUnique({
        where: { rootId_code: { rootId: c.rootId, code } }
      })
    )
      err('该处理单已登记，不能重复占用');
    await tx.financeForm.create({
      data: {
        rootId: c.rootId,
        code,
        gapId: id,
        delta: formatDelta(g),
        ...(g.valuation ? { valuation: g.valuation } : {}),
        unit: g.unit,
        actor: who,
        proof,
        state: 'LINKED',
        createdAt: new Date(c.now)
      }
    });
    g.form = code;
    g.status = '待财务回执';
    label = '关联财务处理单';
    detail = code + ' · ' + proof;
  } else if (
    r.fieldVersion >= 5 &&
    (g.status === '待财务回执' ||
      (g.status === '异常回执' &&
        (r.fieldVersion < 6 || op.type === 'CHASE')) ||
      g.status === '待补正回执') &&
    ['MATCH', 'CHASE'].includes(op.type)
  ) {
    ({ label, detail } = await reconcileReceipt(tx, c, op, l, operationId));
    if (l.details.completedAt && l.status === 'DRAFT') data.kind = 'NOTICE';
  } else if (
    (g.status === '待财务回执' ||
      (g.status === '异常回执' && r.fieldVersion < 6) ||
      g.status === '待解除错单') &&
    (op.type === 'VOID' || (op.type === 'FINISH' && r.fieldVersion < 5))
  ) {
    const code = codeOf(op.code);
    if (g.form !== code) err('关联单号不一致');
    const finish = op.type === 'FINISH';
    const receipt = finish ? codeOf(op.receipt) : null;
    if (
      receipt &&
      (await tx.financeForm.findUnique({
        where: { rootId_receipt: { rootId: c.rootId, receipt } }
      }))
    )
      err('回执号已使用');
    const updated = await tx.financeForm.updateMany({
      where: {
        rootId: c.rootId,
        code,
        gapId: id,
        state: { in: ['LINKED', 'EXCEPTION'] }
      },
      data: {
        state: finish ? 'CONFIRMED' : 'UNLINKED',
        receipt,
        closedAt: new Date(c.now)
      }
    });
    if (updated.count !== 1) err('关联状态已变化');
    if (finish) {
      g.status = '已核对回执';
      g.receipt = receipt;
      l.details.completedAt = c.now;
      if (l.status === 'DRAFT') data.kind = 'NOTICE';
      label = '确认财务回执';
    } else {
      label = '解除误关联';
      delete g.form;
      delete g.exception;
      delete g.exceptionAt;
      delete g.dispute;
      g.status = '待关联处理单';
    }
    detail = [code, receipt, proof].filter(Boolean).join(' · ');
  } else err('当前阶段不可办理');
  traceGap(l.details, r, who, c.now, label, detail);
  if (
    !l.details.completedAt &&
    (g.status !== '异常回执' || op.type === 'RETURN_PLAN')
  )
    l.details.dueAt = c.now + g.policy.final * 60000;
  await tx.line.update({ where, data });
  await tx.round.update({
    where: { id: r.id, version: r.version },
    data: { version: { increment: 1 } }
  });
  return { label, status: g.status, detail, shift: r.shiftNo };
}

async function reconcileReceipt(tx, c, op, l, operationId) {
  const g = l.details.gap,
    code = g.form,
    who = c.actor.personId;
  const form = await tx.financeForm.findUnique({
    where: { rootId_code: { rootId: c.rootId, code } }
  });
  if (
    !form ||
    form.gapId !== l.id ||
    !['LINKED', 'EXCEPTION'].includes(form.state) ||
    !form.valuation ||
    form.unit !== g.unit ||
    form.valuation.sku !== g.valuation?.sku ||
    form.valuation.version !== g.valuation?.version ||
    form.valuation.price !== g.valuation?.price ||
    form.valuation.cents !== g.valuation?.cents ||
    form.delta !== formatDelta(g)
  )
    err('原处理单与差异不匹配，请人工核实');
  const chase = op.type === 'CHASE';
  const outcome = chase ? '跟进' : op.outcome;
  if (chase && g.status !== '异常回执') err('仅能跟进异常回执');
  if (!chase && !['成功', '失败', '未收到', '退回'].includes(outcome))
    err('请选择回执结果', 400);
  const observed = { outcome, proof: op.proof };
  const reasons = [];
  let receipt = null;
  if (!chase) {
    observed.code = codeOf(op.code);
    if (observed.code !== code) reasons.push('单号不符');
    if (outcome !== '成功') reasons.push('回执' + outcome);
    if (op.receipt || outcome === '成功') receipt = codeOf(op.receipt);
    if (receipt) {
      const used = await tx.financeForm.findFirst({
        where: { rootId: c.rootId, receipt }
      });
      if (used) reasons.push('回执号已占用');
    }
    if (outcome === '成功') {
      observed.cents = cents(op.amount, true);
      if (observed.cents !== form.valuation.cents) reasons.push('金额不符');
      if (g.unit !== '元') {
        if (
          typeof op.quantity !== 'string' ||
          !/^[-]?\d{1,8}$/.test(op.quantity) ||
          op.unit !== g.unit
        )
          err('请按原单位录入带方向的整数数量', 400);
        observed.quantity = Number(op.quantity);
        observed.unit = op.unit;
        if (observed.quantity !== g.tier.delta) reasons.push('数量不符');
      }
    }
  }
  if (!Number.isSafeInteger(op.minutes) || op.minutes < 1 || op.minutes > 1440)
    err('异常回查分钟数须为 1 至 1440', 400);
  const success = !chase && !reasons.length;
  const result = success ? 'MATCHED' : chase ? 'FOLLOW' : 'EXCEPTION';
  const label = success ? '对账相符' : chase ? '跟进异常回执' : '异常回执';
  observed.reasons = reasons;
  if (!success) observed.due = c.now + op.minutes * 60000;
  await tx.reconciliation.create({
    data: {
      rootId: c.rootId,
      operationId,
      gapId: l.id,
      formCode: code,
      receipt,
      actor: who,
      result,
      observed,
      createdAt: new Date(c.now)
    }
  });
  await tx.financeForm.update({
    where: { rootId_code: { rootId: c.rootId, code } },
    data: success
      ? { state: 'CONFIRMED', closedAt: new Date(c.now), receipt }
      : { state: 'EXCEPTION' }
  });
  if (!chase) delete g.dispute;
  if (success) {
    delete g.exception;
    g.status = '已核对回执';
    g.receipt = receipt;
    l.details.completedAt = c.now;
  } else {
    g.status = '异常回执';
    g.exceptionAt ??= c.now;
    if (!chase) g.exception = reasons.join('、');
    l.details.dueAt = c.now + op.minutes * 60000;
  }
  return {
    label,
    detail: [code, receipt, ...reasons, op.proof].filter(Boolean).join(' · ')
  };
}
