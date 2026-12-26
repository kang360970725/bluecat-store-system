import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyHandover,
  recordHandover,
  handoverReceipt,
  sheetStatus,
  reminderStage
} from '../../../packages/shared/src/handover.ts';

const out = {
  storeId: 'store',
  post: 'FLOOR',
  personId: 'a',
  role: 'OUT',
  onDuty: true,
  canHold: true,
  canSign: false
};
const incoming = { ...out, role: 'IN', personId: 'b' };
const manager = {
  ...out,
  role: 'SUPERVISOR',
  personId: 'm',
  canSign: true,
  canHold: false
};
const start = (...kinds) => ({
  storeId: 'store',
  id: 'shift-1',
  post: 'FLOOR',
  outgoing: 'a',
  incoming: 'b',
  sourceComplete: true,
  requiresSignature: true,
  version: 1,
  lines: kinds.map((kind, i) => ({
    id: String(i),
    kind,
    owner: 'a',
    holder: ['CASH', 'ITEM', 'PORTION'].includes(kind) ? 'a' : undefined,
    title: kind,
    next: 'check',
    dueAt: 1000,
    status: 'DRAFT',
    version: 1
  }))
});
const run = (sheet, actor, type, extra = {}) =>
  applyHandover(sheet, actor, { type, version: sheet.version, ...extra }, 500);
const onLine = (sheet, actor, type, id = '0', extra = {}) =>
  run(sheet, actor, type, {
    lineId: id,
    version: sheet.lines.find((l) => l.id === id).version,
    ...extra
  });
const send = (sheet) => run(sheet, out, 'SEND');

test('复机保留旧件，实接、送修和管理签字各自有条件', () => {
  const initial = start('SWAP');
  assert.throws(() => send(initial), /复机/);
  const restore = (tag, proof) =>
    onLine(initial, out, 'RESTORE', '0', { tag, proof });
  assert.throws(() => restore('0', '通过'), /标签/);
  assert.throws(() => restore('M08', ' '), /依据/);
  const restored = restore('M08', '开机正常');
  assert.equal(initial.lines.length, 1);
  assert.equal(restored.lines[1].sourceLineId, '0');
  assert.equal(restored.lines[1].holder, 'a');
  const sent = send(restored);
  assert.throws(() => onLine(sent, incoming, 'ACCEPT'), /知会/);
  const dispatch = (s, proof) =>
    onLine(s, incoming, 'DISPATCH_REPAIR', 'M08', {
      destination: '维修点',
      proof
    });
  assert.throws(() => dispatch(sent, 'WX08'), /接物人/);
  const received = onLine(sent, incoming, 'ACCEPT', 'M08');
  assert.equal(sheetStatus(received), 'SIGNING');
  assert.equal(received.lines[1].holder, 'b');
  const signed = run(received, manager, 'SIGN');
  assert.equal(sheetStatus(signed), 'DONE');
  assert.equal(signed.lines[1].repair, undefined);
  assert.throws(() => dispatch(signed, ' '), /依据/);
  const sentOut = dispatch(signed, 'WX08');
  assert.deepEqual(sentOut.lines[1].repair, {
    destination: '维修点',
    proof: 'WX08',
    dispatchedAt: 500
  });
  assert.equal(sentOut.lines[1].completedAt, undefined);
  assert.equal(sentOut.lines[1].owner, 'b');
  assert.equal(sentOut.lines[1].holder, undefined);
  assert.throws(() => dispatch(sentOut, 'WX09'), /一次/);
});
test('部分接收、退回和补正仅影响本行，原期限不变', () => {
  const sent = send(start('ACTION', 'ITEM'));
  const partial = onLine(sent, incoming, 'ACCEPT');
  assert.throws(() => run(partial, manager, 'SIGN'), /接齐/);
  const disputed = onLine(partial, incoming, 'DISPUTE', '1', {
    reason: '缺标签'
  });
  assert.equal(disputed.lines[1].holder, 'a');
  const revised = onLine(disputed, out, 'RESEND', '1', {
    correction: '补标签后点交'
  });
  assert.deepEqual(revised.lines[0], partial.lines[0]);
  assert.equal(revised.lines[1].dueAt, 1000);
  assert.throws(
    () => onLine(revised, incoming, 'ACCEPT', '1', { version: 2 }),
    /变化/
  );
  const accepted = onLine(revised, incoming, 'ACCEPT', '1');
  for (const personId of ['a', 'b'])
    assert.throws(
      () => run(accepted, { ...manager, personId }, 'SIGN'),
      /独立/
    );
  assert.throws(() => onLine(accepted, incoming, 'ACCEPT', '1'), /待接/);
});
test('跨店、串岗、未到岗、无保管资格和非本人均不得接物', () => {
  const sent = send(start('ITEM'));
  for (const change of [
    { storeId: 'elsewhere' },
    { post: 'BAR' },
    { personId: 'a' },
    { onDuty: false },
    { canHold: false }
  ])
    assert.throws(() => onLine(sent, { ...incoming, ...change }, 'ACCEPT'));
  assert.throws(() => onLine(sent, manager, 'ACCEPT'));
  assert.equal(sent.lines[0].holder, 'a');
});
test('同请求重试仅一张回执，换内容拒绝，查询受本人当前范围约束', () => {
  const original = { sheet: start('ITEM'), receipts: [] };
  const op = { type: 'SEND', version: 1 };
  const saved = recordHandover(original, out, 'one', op, 1);
  assert.equal(
    recordHandover(saved, out, 'one', { version: 1, type: 'SEND' }, 2),
    saved
  );
  assert.throws(
    () => recordHandover(saved, out, 'one', { ...op, version: 2 }, 2),
    /更换/
  );
  assert.equal(handoverReceipt(saved, incoming, 'one'), undefined);
  assert.throws(
    () => handoverReceipt(saved, { ...out, storeId: 'x' }, 'one'),
    /无权/
  );
  assert.equal(handoverReceipt(saved, out, 'one').acceptedAt, 1);
  assert.equal(saved.receipts.length, 1);
});
test('未填金额与零元不同，差额保留双方原数', () => {
  const sheet = { ...start('CASH'), post: 'CASHIER', requiresSignature: false };
  const count = (value) =>
    run(sheet, { ...out, post: sheet.post }, 'SEND', { outgoingCents: value });
  for (const value of [undefined, -1, 1.1, NaN])
    assert.throws(() => count(value), /实点/);
  const sent = count(1000);
  const accept = (value) =>
    onLine(sent, { ...incoming, post: sheet.post }, 'ACCEPT', '0', {
      receivedCents: value
    });
  assert.throws(() => accept(undefined), /实点/);
  const result = accept(0);
  assert.equal(result.lines[0].outgoingCents, 1000);
  assert.equal(result.lines[0].receivedCents, 0);
  assert.match(result.lines[0].next, /复核/);
  assert.equal(sheetStatus(result), 'DONE');
});
test('按份实取后才可登记送达，必须有凭据', () => {
  const sent = send(start('PORTION'));
  const complete = (s, proof) =>
    onLine(s, incoming, 'COMPLETE', '0', { proof });
  assert.throws(() => complete(sent, '签收'));
  const taken = onLine(sent, incoming, 'ACCEPT');
  assert.equal(taken.lines[0].holder, 'b');
  assert.throws(() => complete(taken, ' '));
  const delivered = complete(taken, 'B06 签收');
  assert.equal(delivered.lines[0].holder, undefined);
  assert.throws(() => complete(delivered, '第二次'));
});
test('来源缺失不能空交，增加未结后撤销空单', () => {
  const empty = start('EMPTY');
  assert.throws(() => send({ ...empty, sourceComplete: false }));
  assert.throws(() => send(start('EMPTY', 'ITEM')));
  assert.equal(sheetStatus(send(empty)), 'RECEIVING');
  assert.equal(sheetStatus(onLine(send(empty), incoming, 'ACCEPT')), 'SIGNING');
  const added = run(empty, out, 'ADD', {
    title: '未结',
    next: '复核',
    dueAt: 600
  });
  assert.deepEqual(
    added.lines.map((l) => l.kind),
    ['ACTION']
  );
});
test('错峰使用交出和接班两个时钟，接收停催，重大即时', () => {
  const at = (minute, state = 'DRAFT', urgent = false) =>
    reminderStage(minute * 60000, 0, 20 * 60000, state, urgent);
  assert.deepEqual(
    [-16, -15, 0, 29, 30, 50].map((m) => at(m)),
    ['NONE', 'PREPARE', 'MISSING', 'MISSING', 'REMIND', 'ESCALATE']
  );
  assert.equal(at(29, 'SENT'), 'NONE');
  assert.equal(at(0, 'DISPUTED', true), 'URGENT');
  assert.equal(at(51, 'ACCEPTED', true), 'NONE');
});

test('待复看时不签妥，完成复看不撤销已接的旧件', () => {
  const sheet = start('ACTION', 'ITEM');
  sheet.lines[0].requiredBeforeSign = true;
  const received = onLine(
    onLine(send(sheet), incoming, 'ACCEPT', '1'),
    incoming,
    'ACCEPT'
  );
  assert.equal(sheetStatus(received), 'SIGNING');
  assert.throws(() => run(received, manager, 'SIGN'), /复看/);
  const checked = onLine(received, incoming, 'COMPLETE', '0', {
    proof: '现场已复核'
  });
  assert.deepEqual(checked.lines[1], received.lines[1]);
  assert.throws(
    () => run(checked, manager, 'SIGN', { version: received.version }),
    /变化/
  );
  assert.equal(sheetStatus(run(checked, manager, 'SIGN')), 'DONE');
});

test('同人连续值守不能按两人交接，转交资格和保管人均须有效', () => {
  const s = start('ITEM');
  assert.throws(() => send({ ...s, incoming: s.outgoing }), /连续值守/);
  assert.throws(() => run(s, { ...out, canHold: false }, 'SEND'), /保管/);
  s.lines[0].holder = 'someone-else';
  assert.throws(() => send(s), /保管/);
});
