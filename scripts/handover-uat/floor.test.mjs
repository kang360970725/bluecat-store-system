import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  connect,
  initialize as init,
  actorFor,
  readRound,
  submit,
  portionSummary
} from './floor.mjs';
import { serve as start } from './server.mjs';
// Retain coverage for existing first-edition rounds.
const serve = (db, id, port, operator) => start(db, id, port, operator, false);
const initialize = (db, id, post) => init(db, id, post, false);

test('专用库 · 回执写入失败时整笔回滚', async (t) => {
  const db = connect(),
    id = randomUUID();
  t.after(() => db.$disconnect());
  await initialize(db, id);
  const out = actorFor('OUT');
  const failing = {
    $transaction: (fn) =>
      db.$transaction((tx) =>
        fn(
          new Proxy(tx, {
            get: (obj, key) =>
              key === 'receipt'
                ? {
                    findUnique: (args) => tx.receipt.findUnique(args),
                    create() {
                      throw new Error('模拟写回执失败');
                    }
                  }
                : obj[key]
          })
        )
      )
  };
  await assert.rejects(
    submit(failing, id, out, randomUUID(), {
      type: 'REPORT',
      lineId: 'A08',
      version: 1,
      symptom: '黑屏'
    }),
    /模拟写回执失败/
  );
  const state = await readRound(db, id, out);
  assert.equal(state.sheet.version, 1);
  assert.equal(state.sheet.lines[0].kind, 'FAULT');
  assert.equal(state.receipts.length, 0);
  const [{ dbName, isolated }] =
    await db.$queryRaw`SELECT DATABASE() AS dbName, @@skip_networking AS isolated`;
  assert.equal(dbName, 'bluecat_handover_uat');
  assert.equal(Number(isolated), 1);
  const tables = await db.$queryRaw`SHOW TABLES`;
  assert.deepEqual(tables.map((row) => Object.values(row)[0]).sort(), [
    'uat_alert',
    'uat_duty',
    'uat_duty_change',
    'uat_evidence',
    'uat_evidence_payload',
    'uat_finance_form',
    'uat_line',
    'uat_receipt',
    'uat_reconciliation',
    'uat_round',
    'uat_work_event'
  ]);
});

test('HTTP 双端 · 换件、争接、退回、查回执、签字、送修和返件归位', async (t) => {
  const db = connect(),
    id = randomUUID(),
    operator = randomUUID(),
    server = await serve(db, id, 0, operator);
  t.after(async () => {
    await new Promise((r) => server.close(r));
    await db.$disconnect();
  });
  const url =
    'http://127.0.0.1:' + server.address().port + '/api/acceptance/floor';
  async function request(token, path = '', data, expected = 200) {
    const res = await fetch(url + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        'x-bluecat-uat': 'floor-v1',
        'x-uat-session': token,
        'x-uat-operator': operator,
        'Content-Type': 'application/json'
      },
      body: data ? JSON.stringify(data) : undefined
    });
    const json = await res.json();
    assert.equal(res.status, expected, json.message);
    return json;
  }
  const login = async (role) => (await request('', '/session', { role })).token;
  const [a, b, c, m] = await Promise.all(
    ['OUT', 'IN', 'IN', 'SUPERVISOR'].map(login)
  );
  await request('invalid', '', null, 401);
  await request('', '/session', { role: 'ADMIN' }, 403);
  await request(a, '/other/commands', {}, 404);
  const send = (token, operation, operationId = randomUUID(), code = 200) =>
    request(token, '/' + id + '/commands', { operation, operationId }, code);
  const report = { type: 'REPORT', lineId: 'A08', version: 1, symptom: '黑屏' };
  await send(b, report, randomUUID(), 409);
  await send(a, { ...report, personId: 'other' }, randomUUID(), 400);
  const key = randomUUID();
  const [one, two] = await Promise.all([
    send(a, report, key),
    send(a, report, key)
  ]);
  assert.deepEqual(one, two);
  await send(a, { ...report, symptom: '重启' }, key, 409);
  await send(a, {
    type: 'RESTORE',
    lineId: 'A08',
    version: 2,
    tag: 'M08',
    proof: '备用显卡通过开机验证'
  });
  await send(a, { type: 'SEND', version: 3 });
  const item = { type: 'ACCEPT', lineId: 'M08', version: 2 };
  const ids = [randomUUID(), randomUUID()];
  const races = await Promise.all(
    [b, c].map(async (token, i) =>
      fetch(url + '/' + id + '/commands', {
        method: 'POST',
        headers: { 'x-bluecat-uat': 'floor-v1', 'x-uat-session': token },
        body: JSON.stringify({ operationId: ids[i], operation: item })
      })
    )
  );
  assert.deepEqual(races.map((r) => r.status).sort(), [200, 409]);
  const win = ids[races.findIndex((r) => r.ok)];
  const receipt = '/' + id + '/receipts/' + win;
  await request(a, receipt, null, 404);
  assert.equal((await request(await login('IN'), receipt)).version, 5);
  await send(b, {
    type: 'DISPUTE',
    lineId: 'A12',
    version: 2,
    reason: '位置不明'
  });
  await send(a, {
    type: 'RESEND',
    lineId: 'A12',
    version: 3,
    correction: '检查右侧'
  });
  await send(b, { type: 'ACCEPT', lineId: 'A12', version: 4 });
  const sign = (version) => ({ type: 'SIGN', version });
  await send(m, sign(8), randomUUID(), 409);
  await send(b, {
    type: 'COMPLETE',
    lineId: 'A12',
    version: 5,
    proof: '复查无误'
  });
  await send(b, sign(9), randomUUID(), 409);
  await send(m, sign(9));
  const current = await request(m);
  assert.equal(current.phase, 'DONE');
  const getItem = (view) => view.sheet.lines.find((l) => l.id === 'M08');
  assert.equal(getItem(current).holder, '夜班外场');
  assert.equal(getItem(current).completedAt, undefined);
  await send(b, {
    type: 'DISPATCH_REPAIR',
    lineId: 'M08',
    version: 3,
    destination: '演练维修点',
    proof: 'WX-008'
  });
  const close = {
    type: 'CLOSE_REPAIR',
    lineId: 'M08',
    version: 4,
    location: '备件柜 2',
    inspection: '检测正常'
  };
  await send(b, close, randomUUID(), 409);
  await send(b, {
    type: 'RETURN_REPAIR',
    lineId: 'M08',
    version: 4,
    proof: 'Q-008'
  });
  await send(b, { ...close, version: 5 });
  const fresh = connect();
  try {
    const end = await readRound(fresh, id, actorFor('SUPERVISOR'));
    const part = getItem(end);
    assert.equal(part.repair.location, '备件柜 2');
    assert.equal(part.repair.returnProof, 'Q-008');
    assert.equal(part.holder, undefined);
    assert.ok(part.completedAt);
    assert.equal(end.receipts.length, 12);
    assert.equal(end.sheet.signedBy, '值班经理');
    assert.equal(
      (
        await fresh.receipt.findFirstOrThrow({
          where: { roundId: id, operationId: win }
        })
      ).changes.lines[0].previous.holder,
      '白班外场'
    );
  } finally {
    await fresh.$disconnect();
  }
});

test('返件检测失败可再次送修，首次送修和返件凭据保留', async (t) => {
  const db = connect(),
    id = randomUUID();
  t.after(() => db.$disconnect());
  await initialize(db, id);
  const out = actorFor('OUT'),
    receiver = actorFor('IN');
  const doAction = async (actor, type, extra = {}) => {
    const state = await readRound(db, id, actor);
    const action = state.actions.find(
      (a) => a.type === type && a.lineId !== 'A12'
    );
    assert.ok(action, type);
    const op = { type, version: action.version, ...extra };
    if (action.lineId) op.lineId = action.lineId;
    return submit(db, id, actor, randomUUID(), op);
  };
  await doAction(out, 'REPORT', { symptom: '黑屏' });
  await doAction(out, 'RESTORE', { tag: 'M08', proof: '换件复机' });
  await doAction(out, 'SEND');
  await doAction(receiver, 'ACCEPT');
  await doAction(receiver, 'DISPATCH_REPAIR', {
    destination: '维修点',
    proof: '修1'
  });
  await doAction(receiver, 'RETURN_REPAIR', { proof: '收1' });
  const failed = { reason: '仍会黑屏', destination: '维修点', proof: '修1' };
  await assert.rejects(
    doAction(receiver, 'REWORK_REPAIR', failed),
    /新的返修凭据/
  );
  const result = await doAction(receiver, 'REWORK_REPAIR', {
    ...failed,
    proof: '修2'
  });
  const change = result.changes.lines[0];
  assert.equal(change.previous.repair.returnProof, '收1');
  assert.equal(change.previous.repair.proof, '修1');
  assert.equal(change.current.repair.proof, '修2');
  assert.equal(change.current.holder, undefined);
  const state = await readRound(db, id, receiver);
  assert.deepEqual(
    state.actions.filter((a) => a.lineId === 'M08').map((a) => a.type),
    ['RETURN_REPAIR']
  );
  await doAction(receiver, 'RETURN_REPAIR', { proof: '收2' });
  await doAction(receiver, 'CLOSE_REPAIR', {
    inspection: '复检通过',
    location: '柜2'
  });
  const last = await readRound(db, id, receiver);
  assert.equal(
    last.sheet.lines.find((x) => x.id === 'M08').repair.location,
    '柜2'
  );
  assert.equal(last.phase, 'RECEIVING');
});

test('外场跨班接续与授权 · 锁定原轮、保留送修去向、撤权拒绝旧请求', async (t) => {
  const db = connect(),
    id = randomUUID(),
    operator = randomUUID(),
    server = await serve(db, id, 0, operator);
  t.after(async () => {
    await new Promise((done) => server.close(done));
    await db.$disconnect();
  });
  const base =
    'http://127.0.0.1:' + server.address().port + '/api/acceptance/floor';
  async function api(route, body, token = '', admin = false, status = 200) {
    const res = await fetch(base + route, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers: {
        'x-bluecat-uat': 'floor-v1',
        'x-uat-session': token,
        'x-uat-operator': admin ? operator : ''
      }
    });
    const result = await res.json();
    assert.equal(res.status, status, result.message);
    return result;
  }
  const session = (role, shift = 0) =>
    api('/session', { role, shift }, '', true);
  await api('/session', { role: 'SUPERVISOR' }, '', false, 403);
  await api('/pair', { role: 'SUPERVISOR' }, '', true, 403);
  await api('/session', { role: 'IN', shift: 1 }, '', true, 403);
  const { code } = await api('/pair', { role: 'IN' }, '', true);
  const night = await api('/session', { code, role: 'SUPERVISOR' });
  assert.equal(night.role, 'IN');
  await api('/session', { code }, '', false, 403);
  const day = await session('OUT'),
    manager = await session('SUPERVISOR');
  async function op(s, type, fields = {}, lineId) {
    const state = await api('', null, s.token);
    const action = state.actions.find(
      (a) => a.type === type && a.lineId === lineId
    );
    assert.ok(action, type);
    return api(
      '/' + s.id + '/commands',
      {
        operationId: randomUUID(),
        operation: { type, lineId, version: action.version, ...fields }
      },
      s.token
    );
  }
  await op(day, 'REPORT', { symptom: '黑屏' }, 'A08');
  await op(day, 'RESTORE', { tag: 'M08', proof: '开机正常' }, 'A08');
  await op(day, 'SEND');
  await op(night, 'ACCEPT', {}, 'M08');
  await op(
    night,
    'DISPATCH_REPAIR',
    { destination: '维修点', proof: '单01' },
    'M08'
  );
  await op(night, 'ACCEPT', {}, 'A12');
  await op(night, 'COMPLETE', { proof: '耳机正常' }, 'A12');
  await op(manager, 'SIGN');
  const before = await api('', null, night.token);
  const prior = before.sheet.lines.find((l) => l.id === 'M08');
  const next = { type: 'CARRY', version: before.sheet.version };
  const carry = (operationId) =>
    submit(db, id, actorFor('IN'), operationId, next);
  const key = randomUUID();
  const [x, y] = await Promise.all([carry(key), carry(key)]);
  assert.equal(x.changes.following, y.changes.following);
  await assert.rejects(carry(randomUUID()), /变化/);
  assert.deepEqual((await api('', null, night.token)).actions, []);
  const outgoing = await session('OUT', 1);
  assert.equal(outgoing.id, x.changes.following);
  const draft = await api('', null, outgoing.token);
  assert.equal(draft.sheet.lines.length, 1);
  const [item] = draft.sheet.lines;
  assert.equal(item.origin, id);
  assert.equal(item.dueAt, prior.dueAt);
  assert.equal(item.holder, undefined);
  assert.equal(item.repair.proof, '单01');
  // Avoid revoking another tester's active grant. Only this test's own new draft is assigned.
  const substitute = '替班-' + randomUUID();
  await db.duty.create({
    data: {
      storeId: 'fictional-store',
      post: 'FLOOR',
      personId: substitute,
      canHold: true
    }
  });
  await db.round.update({
    where: { id: outgoing.id },
    data: { incoming: substitute }
  });
  await op(outgoing, 'SEND');
  const early = await session('IN', 1);
  assert.equal(early.personId, substitute);
  const readDuty = () => api('/duties', { post: 'FLOOR' }, '', true);
  const grant = (await readDuty()).find((g) => g.personId === early.personId);
  const change = (value, revision) =>
    api(
      '/duties',
      {
        post: 'FLOOR',
        change: {
          field: 'canHold',
          value,
          revision,
          personId: early.personId,
          reason: '验收角色切换'
        }
      },
      '',
      true
    );
  const after = await change(false, grant.revision);
  try {
    await api('', null, early.token, false, 403);
    await api(
      '/' + early.id + '/commands',
      {
        operationId: randomUUID(),
        operation: { type: 'ACCEPT', lineId: 'M08', version: 2 }
      },
      early.token,
      false,
      403
    );
    await api(
      '/' + early.id + '/receipts/' + key,
      null,
      early.token,
      false,
      403
    );
    const restricted = await session('IN', 1);
    assert.ok(
      !(await api('', null, restricted.token)).actions.some(
        (a) => a.type === 'ACCEPT'
      )
    );
  } finally {
    await change(
      true,
      after.find((g) => g.personId === early.personId).revision
    );
  }
  await api('', null, early.token, false, 403);
  const renewed = await session('IN', 1);
  await op(renewed, 'ACCEPT', {}, 'M08');
  const accepted = (await api('', null, renewed.token)).sheet.lines[0];
  assert.equal(accepted.owner, renewed.personId);
  assert.equal(accepted.holder, undefined);
  await op(renewed, 'RETURN_REPAIR', { proof: '返件01' }, 'M08');
  assert.equal(
    (await api('', null, renewed.token)).sheet.lines[0].holder,
    renewed.personId
  );
  await op(
    renewed,
    'CLOSE_REPAIR',
    { location: '柜1', inspection: '正常' },
    'M08'
  );
  await op(await session('SUPERVISOR', 1), 'SIGN');
  assert.equal((await api('', null, renewed.token)).phase, 'DONE');
});

test('收银盲点、差异随班、吧员余单与空岗权限隔离', async (t) => {
  const db = connect();
  t.after(() => db.$disconnect());
  const cash = randomUUID(),
    bar = randomUUID();
  await initialize(db, cash, 'CASHIER');
  await initialize(db, bar, 'BAR');
  const act = async (id, actor, type, lineId, fields = {}) => {
    const state = await readRound(db, id, actor);
    const choice = state.actions.find(
      (a) => a.type === type && a.lineId === lineId
    );
    assert.ok(choice, type);
    return submit(db, id, actor, randomUUID(), {
      type,
      version: choice.version,
      ...(lineId ? { lineId } : {}),
      ...fields
    });
  };
  const out = actorFor('OUT', 'CASHIER'),
    incoming = actorFor('IN', 'CASHIER');
  await assert.rejects(readRound(db, cash, actorFor('IN', 'BAR')), /无权/);
  await assert.rejects(readRound(db, bar, incoming), /无权/);
  for (const amount of ['', '-1', '1.005', '1e3', ' 0', 'NaN', 1, undefined])
    await assert.rejects(act(cash, out, 'SEND', undefined, { amount }), /实点/);
  await act(cash, out, 'SEND', undefined, { amount: '283.12' });
  const blind = JSON.stringify(await readRound(db, cash, incoming));
  assert.ok(
    !blind.includes('28312') &&
      !blind.includes('283.12') &&
      !blind.includes('outgoingCents')
  );
  await act(cash, incoming, 'ACCEPT', 'C01', { amount: '0' });
  await act(cash, incoming, 'ACCEPT', '052');
  const received = await readRound(db, cash, incoming);
  assert.equal(received.phase, 'DONE');
  const box = received.sheet.lines.find((l) => l.id === 'C01');
  assert.equal(box.outgoingCents, 28312);
  assert.equal(box.receivedCents, 0);
  assert.equal(box.holder, incoming.personId);
  const next = (await act(cash, incoming, 'CARRY')).changes.following;
  const nextOut = actorFor('OUT', 'CASHIER', 1);
  const draft = await readRound(db, next, nextOut);
  assert.equal(
    draft.sheet.lines.find((l) => l.id === 'C01').outgoingCents,
    undefined
  );
  assert.deepEqual(
    draft.sheet.lines.map((l) => l.id),
    ['052', 'C01', 'DIFF-0']
  );
  await act(next, nextOut, 'SEND', undefined, { amount: '10' });
  const second = actorFor('IN', 'CASHIER', 1);
  await act(next, second, 'ACCEPT', 'C01', { amount: '10.00' });
  await act(next, second, 'ACCEPT', 'DIFF-0');
  await act(next, second, 'COMPLETE', 'DIFF-0', { proof: '复核单 01' });
  assert.equal(
    (await readRound(db, cash, incoming)).sheet.lines.find(
      (l) => l.id === 'C01'
    ).receivedCents,
    0
  );
  const b = actorFor('IN', 'BAR');
  await act(bar, actorFor('OUT', 'BAR'), 'SEND');
  await act(bar, b, 'ACCEPT', '027-2');
  await act(bar, b, 'ACCEPT', '031');
  await act(bar, b, 'COMPLETE', '031', { proof: '批次已核' });
  const nextBar = (await act(bar, b, 'CARRY')).changes.following;
  const barOut = actorFor('OUT', 'BAR', 1),
    barIn = actorFor('IN', 'BAR', 1);
  await act(nextBar, barOut, 'SEND');
  const pending = await readRound(db, nextBar, barIn);
  assert.equal(pending.sheet.lines.length, 1);
  assert.equal(pending.sheet.lines[0].holder, b.personId);
  assert.equal(pending.sheet.lines[0].origin, bar);
  await act(nextBar, barIn, 'ACCEPT', '027-2');
  await act(nextBar, barIn, 'COMPLETE', '027-2', { proof: 'B06 签收' });
  const final = await readRound(db, nextBar, barIn);
  assert.deepEqual(await portionSummary(db, bar), [
    {
      id: '027-2',
      title: '订单 027 · 第 2 杯 / 共 2 杯',
      holder: null,
      delivered: true
    }
  ]);
  await assert.rejects(portionSummary(db, cash), /范围/);
  assert.equal(final.sheet.lines[0].holder, undefined);
  assert.equal(final.actions.length, 0);
});
