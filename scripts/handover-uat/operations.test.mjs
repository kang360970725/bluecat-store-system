import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  connect,
  initialize,
  actorFor,
  readRound,
  submit,
  portionSummary
} from './floor.mjs';
import { changeDuty, verifyDuty } from './duties.mjs';
async function fixture(t, post) {
  const db = connect();
  t.after(() => db.$disconnect());
  const id = randomUUID();
  await initialize(db, id, post);
  function round(id, shift = 0) {
    const who = (role) => actorFor(role, post, shift);
    const view = (role = 'IN') => readRound(db, id, who(role));
    const issue = async (role, type, lineId, fields = {}) => {
      const action = (await view(role)).actions.find(
        (a) => a.type === type && a.lineId === lineId
      );
      assert.ok(action, [type, lineId].join(' '));
      const defaults = Object.fromEntries(
        action.fields.map((f) => [
          f.key,
          f.options?.[0] ?? (f.key === 'minutes' ? '15' : '验收依据')
        ])
      );
      return submit(db, id, who(role), randomUUID(), {
        type,
        version: action.version,
        ...(lineId ? { lineId } : {}),
        ...defaults,
        ...fields
      });
    };
    const carry = async () =>
      round((await issue('IN', 'CARRY')).changes.following, shift + 1);
    const line = async (key, role) =>
      (await view(role)).sheet.lines.find((l) => l.id === key);
    return {
      id,
      view,
      issue,
      carry,
      line,
      db,
      who,
      out: (...args) => issue('OUT', ...args),
      take: (...args) => issue('IN', ...args),
      manager: (...args) => issue('SUPERVISOR', ...args)
    };
  }
  return round(id);
}
test('七项独立核对 · 盲点、零值、去重、实收差异及授权封袋', async (t) => {
  const f = await fixture(t, 'CASHIER');
  await f.out('DESK', 'C02');
  await f.out('DESK', 'C03', { ground: '未核' });
  await f.out('COUNT', 'C01', { amount: '300.93' });
  await f.out('SEAL', 'BAG', { seal: 'S1' });
  for (const [id, qty] of Object.entries({
    C04: '25',
    C05: '0',
    C06: '16',
    C07: '24'
  }))
    await f.out('STOCK_OUT', id, {
      qty,
      relation: id === 'C04' ? '待核' : '已核清'
    });
  assert.equal(
    (await f.view('OUT')).actions.some((a) => a.type === 'SEND'),
    false
  );
  await f.out('STOCK_OUT', 'C04', { qty: '25' });
  await f.out('SEND');
  assert.equal((await f.line('C04')).expected, 25);
  assert.equal((await f.line('C06')).expected, 16);
  for (const role of ['IN', 'SUPERVISOR']) {
    assert.doesNotMatch(
      JSON.stringify(await f.view(role)),
      /30093|300\.93|outQty/
    );
  }
  await f.take('COUNT', 'C01', { amount: '291' });
  await f.take('RECEIVE', 'C01', { amount: '290.93' });
  assert.match((await f.line('D0-C01')).next, /-10.00/);
  await f.take('ACCEPT', '052');
  for (const id of ['C02', 'C03']) await f.take('CHECK_IN', id);
  for (const [id, qty] of Object.entries({
    C04: '25',
    C05: '0',
    C06: '16',
    C07: '24'
  }))
    await f.take('STOCK_IN', id, { qty });
  assert.match((await f.line('D0-C05')).next, /-12袋/);
  await assert.rejects(f.take('TAKE_BAG', 'BAG', { seal: 'X' }), /封签/);
  await f.take('TAKE_BAG', 'BAG', { seal: 'S1' });
  const actor = f.who('SUPERVISOR');
  const grant = await verifyDuty(f.db, actor);
  assert.equal(grant.canCollect, false);
  assert.ok(
    !(await f.view('SUPERVISOR')).actions.some((a) => a.type === 'COLLECT')
  );
  const change = {
    field: 'canCollect',
    personId: actor.personId,
    reason: '虚构验收'
  };
  const enabled = await changeDuty(f.db, 'CASHIER', {
    ...change,
    revision: grant.revision,
    value: true
  });
  try {
    await f.manager('COLLECT', 'BAG', { seal: 'S1', receipt: 'TEST1' });
  } finally {
    await changeDuty(f.db, 'CASHIER', {
      ...change,
      revision: enabled.revision,
      value: false
    });
  }
  const n = await f.carry();
  assert.equal((await n.line('C01')).checked, false);
  assert.equal((await n.line('C04')).outQty, undefined);
  assert.equal((await n.line('BAG')).seal, undefined);
  assert.equal((await n.line('D0-C01')).fromRound, f.id);
  assert.equal((await n.line('FOLLOW-0-C03')).followUp, true);
});
async function inspect(f) {
  await f.out('ZONE', 'F00');
  for (const id of ['G01', 'G02', 'G03'])
    await f.out('LOCATE', id, {
      tag: id,
      place: id === 'G01' ? '借出 A16' : '柜内'
    });
  for (const id of ['F-A08', 'F-A12', 'F-A16', 'F-CLEAN', 'F-Z'])
    await f.out('INSPECT', id, id === 'F-A12' ? { p5: '未核' } : {});
  await f.out('SEND');
  for (const a of (await f.view()).actions.filter((x) =>
    ['CHECK_IN', 'ACCEPT'].includes(x.type)
  ))
    await f.take(a.type, a.lineId);
  assert.equal((await f.line('G01')).holder, undefined);
  assert.match(
    (await f.view()).summary[1],
    /鼠标③ 3\/0\/0\/0.*鼠标⑥ 2\/0\/1\/0/
  );
  assert.ok(
    !(await f.view('SUPERVISOR')).actions.some((a) => a.type === 'SIGN')
  );
  await f.take('RECHECK', 'F-A12');
  if (await f.line('A12')) await f.take('COMPLETE', 'A12');
  await f.manager('SIGN');
}
test('外场全巡 · 未核阻签、未复机跨班、换件后送修与归位', async (t) => {
  const f = await fixture(t, 'FLOOR');
  await f.out('REPORT', 'A08');
  await f.out('DEFER', 'A08');
  await inspect(f);
  const n = await f.carry();
  assert.deepEqual((await f.view()).actions, []);
  assert.equal((await n.line('A08')).dueAt, (await f.line('A08')).dueAt);
  assert.equal((await n.line('F-A16')).checked, undefined);
  await inspect(n);
  assert.ok(
    !(await n.view()).actions.some(
      (a) => a.lineId === 'A08' && a.type === 'COMPLETE'
    )
  );
  await assert.rejects(n.take('FIX_SWAP', 'A08', { tag: 'G01' }), /标签/);
  await n.take('FIX_SWAP', 'A08', { tag: 'M12' });
  assert.equal((await n.line('M12')).holder, n.who('IN').personId);
  await n.take('DISPATCH_REPAIR', 'M12');
  await n.take('RETURN_REPAIR', 'M12');
  await n.take('CLOSE_REPAIR', 'M12');
  assert.ok((await n.line('M12')).completedAt);
});
test('逐杯改单、暂停换位、补做、取消、停用与跨班恢复', async (t) => {
  const f = await fixture(t, 'BAR');
  await f.out('MOVE', '027-2', { target: 'A12' });
  await f.out('REMAKE', '027-2');
  assert.equal((await f.line('027-2')).holder, undefined);
  await f.out('MAKE', '027-2');
  await f.out('MAKE', '027-2');
  await assert.rejects(f.out('DELIVER', '027-2', { target: 'B06' }), /位置/);
  await f.out('AMEND', '027-3');
  await f.out('CANCEL', '027-3');
  await f.out('BATCH', '031', { opened: '缺失', qty: '100' });
  assert.ok(!(await f.view('OUT')).actions.some((a) => a.type === 'REOPEN'));
  await f.out('SEND');
  await f.take('CHECK_IN', '031');
  await f.take('ACCEPT', '031-1');
  assert.equal((await f.line('031-1')).holder, undefined);
  await f.take('ACCEPT', '027-2');
  await f.take('DELIVER', '027-2', { target: 'A12' });
  const p = await portionSummary(f.db, f.id);
  assert.equal(p.filter((l) => l.delivered).length, 1);
  assert.equal(p.filter((l) => l.cancelled).length, 1);
  const n = await f.carry();
  assert.equal(await n.line('027-3'), undefined);
  await n.out('RESTOCK', '031', { qty: '250' });
  assert.ok((await n.line('031')).stopped);
  await n.out('REOPEN', '031');
  await n.out('RESUME', '031-1');
  await n.out('STOP', '031');
  assert.ok((await n.line('031-1')).paused);
  await n.out('RESTOCK', '031', { qty: '120' });
  await n.out('REOPEN', '031');
  await n.out('RESUME', '031-1');
  await n.out('MAKE', '031-1');
  assert.equal((await n.line('031-1')).holder, n.who('OUT').personId);
  await n.out('MAKE', '031-1');
  assert.equal((await n.line('031-1')).holder, n.who('OUT').personId);
  await n.out('DELIVER', '031-1', { target: 'A16' });
  assert.ok((await n.line('031-1')).completedAt);
});

import { oversight } from './manager.mjs';
import { serve } from './server.mjs';
test('店长监管只读汇总、协调不接物、原岗处理后独立回查、超时与最新班次', async (t) => {
  const f = await fixture(t, 'BAR');
  const roots = { BAR: f.id };
  const initial = await oversight(f.db, roots);
  assert.equal(initial.cards[0].missing, 4);
  assert.equal(initial.cards[0].reminder, '准备交出');
  assert.equal(
    (await oversight(f.db, roots, Date.now() + 46 * 60000)).cards[0].reminder,
    '升级协调'
  );
  const cup = await f.line('027-3');
  await f.manager('COORDINATE', '027-3');
  assert.equal((await f.line('027-3')).holder, cup.holder);
  await assert.rejects(
    submit(f.db, f.id, f.who('IN'), randomUUID(), {
      type: 'VERIFY',
      lineId: '027-3',
      version: 2,
      proof: '冒签'
    }),
    /状态/
  );
  await f.out('CANCEL', '027-3');
  await f.out('BATCH', '031', { qty: '20' });
  await f.out('SEND');
  await f.take('CHECK_IN', '031');
  await f.take('DISPUTE', '027-2');
  assert.equal((await oversight(f.db, roots)).cards[0].disputed, 1);
  await f.out('RESEND', '027-2');
  await f.take('ACCEPT', '027-2');
  await f.take('ACCEPT', '031-1');
  assert.equal((await f.line('031-1')).holder, undefined);
  const second = await f.carry();
  const review = (await second.view('SUPERVISOR')).sheet.lines.find(
    (l) => l.managerOnly
  );
  assert.ok(review);
  await second.manager('VERIFY', review.id);
  assert.equal((await oversight(f.db, roots)).cards[0].shift, 1);
  await second.manager('COORDINATE', '031');
  await second.manager('VERIFY', '031');
  assert.equal((await second.line('031')).stopped, true);
  assert.equal((await second.line('031')).holder, f.who('IN').personId);
});
test('监管接口只允许本机管理控制台，员工会话无法进入', async (t) => {
  const db = connect();
  const operator = randomUUID();
  const server = await serve(db, randomUUID(), 0, operator);
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await db.$disconnect();
  });
  const url =
    'http://127.0.0.1:' + server.address().port + '/api/acceptance/floor';
  const headers = { 'x-bluecat-uat': 'floor-v1', 'x-uat-operator': operator };
  const grant = await (
    await fetch(url + '/session', {
      method: 'POST',
      headers,
      body: JSON.stringify({ role: 'IN' })
    })
  ).json();
  const reply = await fetch(url + '/manager', {
    headers: { 'x-bluecat-uat': 'floor-v1', 'x-uat-session': grant.token }
  });
  assert.notEqual(reply.status, 200);
  const allowed = await (await fetch(url + '/manager', { headers })).json();
  assert.equal(allowed.cards.length, 3);
  const region = url + '/regional';
  assert.notEqual(
    (
      await fetch(region, {
        headers: { ...headers, 'x-uat-session': grant.token }
      })
    ).status,
    200
  );
  const stores = async () =>
    (await (await fetch(region, { headers })).json()).stores;
  assert.equal((await stores()).length, 1);
  const enabled = await fetch(region, {
    headers,
    method: 'POST',
    body: JSON.stringify({ enable: true })
  });
  assert.equal(enabled.status, 200);
  // New comparison desks are out of scope until their own admin grants access.
  assert.equal((await stores()).length, 1);
  assert.notEqual(
    (
      await fetch(url.replace('/api/', '/comparison/api/') + '/manager', {
        headers
      })
    ).status,
    200
  );
  assert.doesNotMatch(
    JSON.stringify(allowed),
    /counts|outgoingCents|receivedCents/
  );
});

test('退回时只更正本项，保留历次实点，失效现金请求不得复用', async (t) => {
  const f = await fixture(t, 'CASHIER');
  await f.out('NO_BAG', 'BAG');
  for (const id of ['C02', 'C03']) await f.out('DESK', id);
  for (const id of ['C04', 'C05', 'C06', 'C07'])
    await f.out('STOCK_OUT', id, { qty: '12' });
  await f.out('COUNT', 'C01', { amount: '305.01' });
  await f.out('SEND');
  await f.take('CHECK_IN', 'C02');
  await f.take('COUNT', 'C01', { amount: '0' });
  await f.take('DISPUTE', 'C01');
  await f.out('REVISE_COUNT', 'C01', { amount: '300.01' });
  assert.doesNotMatch(
    JSON.stringify(await f.view()),
    /305\.01|300\.01|30501|30001/
  );
  assert.equal((await f.line('C02')).status, 'ACCEPTED');
  assert.ok(!(await f.view()).actions.some((a) => a.type === 'RECEIVE'));
  await assert.rejects(
    f.take('COUNT', 'C01', { amount: '290.01', currency: '其他' }),
    /选项/
  );
  await f.take('COUNT', 'C01', { amount: '290.01' });
  await f.take('RECEIVE', 'C01', { amount: '290.01' });
  const receipts = (await f.view('SUPERVISOR')).receipts
    .map((x) => x.details)
    .join(' ');
  assert.match(receipts, /¥305\.01/);
  assert.match(receipts, /¥0 /);
  assert.equal((await f.line('C01')).outgoingCents, 30001);
  assert.match((await f.line('D0-C01')).next, /-10\.00/);
});
test('实取后换位，拒绝旧版本送达和取消后重复送达', async (t) => {
  const f = await fixture(t, 'BAR');
  await f.out('PICKUP', '027-2');
  const { version } = await f.line('027-2');
  await f.out('MOVE', '027-2', { target: 'A08' });
  const op = {
    type: 'DELIVER',
    lineId: '027-2',
    target: 'B06',
    method: '吧员自送',
    proof: '验收',
    version
  };
  await assert.rejects(
    submit(f.db, f.id, f.who('OUT'), randomUUID(), op),
    /状态/
  );
  await f.out('CANCEL', '027-2');
  assert.equal((await f.line('027-2')).holder, undefined);
  assert.ok(!(await f.view('OUT')).actions.some((a) => a.lineId === '027-2'));
});

test('逐台新报停机后重做末巡，拒绝正常覆盖，保留现场签字意见和原期限', async (t) => {
  const f = await fixture(t, 'FLOOR');
  await f.out('REPORT', 'A08');
  await f.out('RESTORE', 'A08', { tag: 'M99' });
  await f.out('ZONE', 'F00');
  for (const tag of ['G01', 'G02', 'G03']) await f.out('LOCATE', tag, { tag });
  for (const id of ['F-A08', 'F-A12', 'F-A16', 'F-CLEAN', 'F-Z'])
    await f.out('INSPECT', id);
  await f.out('OUTAGE', 'F-A16');
  assert.equal((await f.line('F-Z')).checked, false);
  await assert.rejects(f.out('INSPECT', 'F-A16', { p0: '正常' }), /选项/);
  await f.out('INSPECT', 'F-A16');
  await f.out('INSPECT', 'F-Z');
  await f.out('SEND');
  for (const a of (await f.view()).actions.filter((a) =>
    ['ACCEPT', 'CHECK_IN'].includes(a.type)
  ))
    await f.take(a.type, a.lineId);
  await f.take('COMPLETE', 'A12');
  await assert.rejects(
    submit(f.db, f.id, f.who('SUPERVISOR'), randomUUID(), {
      type: 'SIGN',
      version: (await f.view()).sheet.version
    }),
    /独立现场意见/
  );
  await f.manager('SIGN', undefined, { opinion: 'A16 已隔离' });
  assert.equal((await f.view()).receipts[0].details, 'A16 已隔离');
  const next = await f.carry();
  assert.equal(
    (await next.line('DOWN-A16')).dueAt,
    (await f.line('DOWN-A16')).dueAt
  );
});

test('收银差异独立审批、退回补证、跨班接续和并发防重，审批不改钱物', async (t) => {
  const f = await fixture(t, 'CASHIER');
  await f.out('COUNT', 'C01', { amount: '300' });
  for (const id of ['C02', 'C03']) await f.out('DESK', id);
  const goods = { C04: '25', C05: '12', C06: '16', C07: '24' };
  for (const [id, qty] of Object.entries(goods))
    await f.out('STOCK_OUT', id, { qty });
  await f.out('NO_BAG', 'BAG');
  await f.out('SEND');
  await f.take('COUNT', 'C01', { amount: '291' });
  await f.take('RECEIVE', 'C01', { amount: '290' });
  for (const id of ['C02', 'C03']) await f.take('CHECK_IN', id);
  for (const [id, qty] of Object.entries(goods))
    await f.take('STOCK_IN', id, { qty: id === 'C07' ? '26' : qty });
  await f.take('TAKE_BAG', 'BAG');
  await f.take('ACCEPT', '052');
  const id = 'D0-C01',
    stock = 'D0-C07',
    source = await f.line('C01'),
    gap = (await f.line(id)).gap;
  assert.deepEqual(
    [gap.original, gap.reference, gap.compared],
    [30000, 29100, 29000]
  );
  assert.ok(
    !(await f.view()).actions.some(
      (a) => a.lineId === id && a.type === 'COMPLETE'
    )
  );
  await assert.rejects(
    f.take('GAP_SUBMIT', stock, { recount: '26.5' }),
    /整数/
  );
  await f.take('GAP_SUBMIT', stock, { recount: '26' });
  await f.take('GAP_SUBMIT', id, { recount: '290.00' });
  assert.ok(
    !(await f.view('SUPERVISOR')).actions.some((a) => a.type === 'GAP_APPROVE')
  );
  const m = f.who('SUPERVISOR'),
    grant = await verifyDuty(f.db, m);
  const set = (revision, value) =>
    changeDuty(f.db, 'CASHIER', {
      revision,
      value,
      field: 'canApprove',
      reason: '独立核查',
      personId: m.personId
    });
  const enabled = await set(grant.revision, true);
  try {
    assert.equal(enabled.canCollect, false);
    await f.manager('GAP_RETURN', id, { reason: '补充原流水' });
    const first = (await f.line(id)).gap.firstSubmittedAt;
    await f.take('GAP_SUBMIT', id, { recount: '290' });
    const next = await f.carry();
    assert.ok(!(await f.view('SUPERVISOR')).actions.length);
    assert.equal((await next.line(id, 'OUT')).gap.firstSubmittedAt, first);
    assert.equal((await next.line(id, 'OUT')).gap.firstDue, gap.firstDue);
    assert.doesNotMatch(JSON.stringify(await next.view()), /30000|290\.00/);
    const op = {
      type: 'GAP_APPROVE',
      lineId: id,
      version: 1,
      proof: '核对完毕',
      ref: '原单 123'
    };
    const key = randomUUID(),
      send = () => submit(next.db, next.id, m, key, op);
    const [one, two] = await Promise.all([send(), send()]);
    assert.deepEqual(one, two);
    await assert.rejects(submit(next.db, next.id, m, randomUUID(), op), /状态/);
    const done = await next.line(id, 'SUPERVISOR');
    assert.ok(done.completedAt);
    assert.equal(done.kind, 'NOTICE');
    assert.equal(done.gap.status, '审批通过');
    assert.deepEqual(await f.line('C01'), source);
    assert.equal((await next.line(stock, 'OUT')).gap.status, '待审批');
    await next.manager('GAP_RETURN', stock);
    await next.out('GAP_SUBMIT', stock, { recount: '26' });
    assert.equal(
      (await next.line(stock, 'OUT')).gap.submittedBy,
      next.who('OUT').personId
    );
    await next.out('COUNT', 'C01', { amount: '290' });
    for (const row of ['C02', 'C03']) await next.out('DESK', row);
    for (const [row, qty] of Object.entries(goods))
      await next.out('STOCK_OUT', row, { qty });
    await next.out('NO_BAG', 'BAG');
    await next.out('SEND');
    assert.ok(!(await next.view()).actions.some((a) => a.lineId === id));
    await next.take('ACCEPT', stock);
    assert.equal(
      (await next.line(stock, 'SUPERVISOR')).owner,
      next.who('IN').personId
    );
    const held = (await next.line(stock, 'SUPERVISOR')).gap;
    assert.equal(held.trail.at(-1).label, '接手跟进');
    assert.equal(held.status, '待审批');
    await next.manager('GAP_APPROVE', stock);
    assert.equal((await next.line(stock, 'SUPERVISOR')).gap.status, '审批通过');
  } finally {
    await set(enabled.revision, false);
  }
});
