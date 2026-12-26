import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialize, connect, actorFor, readRound, submit } from './floor.mjs';
import { checks } from './inspections.mjs';
import {
  uploadEvidence,
  recordWork,
  inspectionBoard,
  previewPhoto,
  employeeWork,
  syncAlerts,
  ackAlert
} from './fieldwork.mjs';
const sharp = createRequire(
  new URL('../../apps/server/package.json', import.meta.url)
)('sharp');
async function fixture(t, version = 3) {
  const db = connect(),
    roots = { FLOOR: randomUUID(), CASHIER: randomUUID(), BAR: randomUUID() };
  t.after(() => db.$disconnect());
  for (const [post, id] of Object.entries(roots))
    await initialize(db, id, post, true, version);
  const board = () => inspectionBoard(db, roots);
  async function perform(id, type, fields, who = null) {
    const row = (await board()).rows.find((x) => x.id === id);
    const data = {
      operationId: 'w-' + randomUUID(),
      operation: { type, lineId: id, version: row.cycle, ...fields }
    };
    return recordWork(db, roots, who, who ? roots[who.post] : 'manager', data);
  }
  async function photo(lineId, type, version, image, who = null, wide = false) {
    return (
      await uploadEvidence(db, roots, who, who ? roots[who.post] : 'manager', {
        lineId,
        type,
        version,
        image,
        wide
      })
    ).id;
  }
  return { db, roots, perform, photo, board };
}
async function img(color) {
  return (
    await sharp({
      create: { width: 128, height: 100, channels: 3, background: color }
    })
      .png()
      .toBuffer()
  ).toString('base64');
}
test('一周 76 项日检及 53 个拍照标记，周一无追加，六个专项各一次', () => {
  const rows = [];
  for (let d = 21; d <= 27; d++) {
    const day = '2026-12-' + d;
    const list = checks({
      day,
      now: Date.parse(day + 'T12:00:00+08:00'),
      latest: { FLOOR: { fieldVersion: 2 }, BAR: {}, CASHIER: {} },
      actor: actorFor('SUPERVISOR'),
      events: []
    }).filter((r) => r.period === 'DAY');
    assert.equal(list.length, d === 21 ? 10 : 11);
    rows.push(...list);
  }
  assert.equal(rows.length, 76);
  assert.equal(rows.filter((r) => r.photo).length, 53);
  assert.deepEqual(
    rows.filter((r) => r.code.startsWith('W')).map((r) => r.code),
    ['W02', 'W03', 'W04', 'W05', 'W06', 'W07']
  );
});
test('照片解码、同轮限定复用、跨轮重传与无效编号拦截', async (t) => {
  const f = await fixture(t),
    id = 'I-PEAK-P03',
    type = 'I_OK',
    data = await img('red');
  await assert.rejects(f.photo(id, type, 0, 'AAAA'), /照片/);
  const ref = await f.photo(id, type, 0, data, null, true);
  await assert.rejects(previewPhoto(f.db, f.roots, ref), /未找到/);
  await f.perform(id, type, {
    count: '0',
    seats: '无',
    photo: ref,
    proof: '同机位全景'
  });
  const seen = await previewPhoto(f.db, f.roots, ref);
  assert.equal(
    (await sharp(Buffer.from(seen.image, 'base64')).metadata()).format,
    'jpeg'
  );
  await f.perform('I-PEAK-P04', type, { photo: ref, proof: '现场未变' });
  const reused = (await f.board()).rows.find(
    (r) => r.code === 'P04' && r.period === 'PEAK'
  );
  assert.equal(reused.reusedFrom, id);
  await assert.rejects(
    f.perform('I-NIGHT-P04', type, { photo: ref, proof: '跨轮' }),
    /同轮/
  );
  const repeat = await f.photo('I-NIGHT-P04', type, 0, data);
  await assert.rejects(
    f.perform('I-NIGHT-P04', type, { photo: repeat, proof: '重传' }),
    /已用于/
  );
  await assert.rejects(
    f.perform('I-PEAK-P10', type, { photo: '编号', proof: '虚构' }),
    /拍摄/
  );
});
test('整改到点不催、升级去重、仅本人知悉、补证后解除，复查独立计时', async (t) => {
  const f = await fixture(t),
    id = 'I-DAY-A01',
    a = actorFor('OUT');
  const get = async () => (await f.board()).rows.find((r) => r.id === id);
  await f.perform(id, 'I_WAIT', {
    point: '入口',
    proof: '待核',
    owner: a.personId,
    minutes: '1'
  });
  const due = (await get()).dueAt;
  const tick = (now) => syncAlerts(f.db, f.roots, now);
  assert.equal((await tick(due)).length, 0);
  const first = await tick(due + 1);
  assert.equal(first.length, 1);
  await assert.rejects(
    ackAlert(f.db, f.roots, actorFor('IN'), f.roots.FLOOR, first[0]),
    /收件人/
  );
  await ackAlert(f.db, f.roots, a, f.roots.FLOOR, first[0]);
  assert.ok((await tick(due + 1000))[0].ackAt);
  assert.equal((await tick(due + 600000)).length, 2);
  await Promise.all([tick(due + 1800000), tick(due + 1800000)]);
  assert.equal((await f.board()).alerts.length, 3);
  await assert.rejects(
    f.photo(id, 'I_FIX', 1, await img('blue'), actorFor('IN')),
    /不可/
  );
  const photo = await f.photo(id, 'I_FIX', 1, await img('blue'), a);
  await f.perform(id, 'I_FIX', { photo, proof: '现场已清' }, a);
  assert.equal((await f.board()).alerts.length, 0);
  const review = await get();
  assert.equal((await tick(review.nextDue + 1))[0].recipient, '值班经理');
  await f.perform(id, 'I_PASS', {
    visit: '本人到场',
    proof: '复查通过',
    photo: await f.photo(id, 'I_PASS', 2, await img('green'))
  });
  assert.equal((await tick(due + 4000000)).length, 0);
});

import { controlBoard } from './fieldwork.mjs';
import { changeDuty, verifyDuty } from './duties.mjs';
async function action(f, role, item, type, input = {}) {
  const scope = typeof role === 'string' ? role : f.roots[role.post];
  const rows =
    typeof role === 'string'
      ? (await controlBoard(f.db, f.roots, scope)).rows
      : (await employeeWork(f.db, f.roots, role, scope)).queue;
  const a = rows
    .find((r) => r.id === item)
    ?.actions.find((x) => x.type === type);
  assert.ok(a, item + ' ' + type);
  const args = Object.fromEntries(
    a.fields.map((k) => [
      k.key,
      k.options?.[0] ?? (k.key === 'minutes' ? '15' : '现场测试')
    ])
  );
  const body = {
    operationId: 'w-' + randomUUID(),
    operation: { lineId: item, type, version: a.version, ...args, ...input }
  };
  const run = () => recordWork(f.db, f.roots, role, scope, body);
  return { receipt: await run(), run };
}
test('无人接班先协调，改派拒旧候选，实接后督导退回补证才解锁', async (t) => {
  const f = await fixture(t),
    id = 'T-FLOOR-0',
    post = 'FLOOR';
  const check = () =>
    f.db.round.findUniqueOrThrow({ where: { id: f.roots.FLOOR } });
  await action(f, 'manager', id, 'T_IN');
  assert.equal((await check()).control.original, '夜班外场');
  await action(f, 'manager', id, 'T_ASSIGN', { candidate: '早班外场' });
  const old = actorFor('IN', post, 1);
  await action(f, 'manager', id, 'T_ASSIGN', { candidate: '支援外场' });
  await assert.rejects(
    employeeWork(f.db, f.roots, old, f.roots.FLOOR),
    /授权班次/
  );
  const candidate = { ...old, personId: '支援外场' };
  const receipt = await action(f, candidate, id, 'T_TAKE');
  assert.deepEqual(await receipt.run(), receipt.receipt);
  assert.equal((await check()).control.status, 'REVIEW');
  await assert.rejects(
    recordWork(f.db, f.roots, null, 'manager', {
      operationId: 'w-' + randomUUID(),
      operation: {
        lineId: id,
        type: 'T_PASS',
        version: (await check()).version,
        visit: '本人到场',
        proof: '代签'
      }
    }),
    /变化/
  );
  await action(f, 'audit', id, 'T_RETURN');
  await action(f, candidate, id, 'T_SUPPLY');
  await action(f, 'audit', id, 'T_PASS');
  assert.equal((await check()).control.status, 'CLOSED');
  assert.equal((await check()).control.reviewer, '区域督导');
  assert.ok(
    (await readRound(f.db, f.roots.FLOOR, actorFor('OUT'))).actions.length
  );
});
test('收银失权立即告警，协调和指派不动钱物，封签不符整笔回滚', async (t) => {
  const f = await fixture(t),
    id = 'T-CASHIER-0',
    actor = actorFor('OUT', 'CASHIER');
  const out = async (type, lineId, params) =>
    submit(f.db, f.roots.CASHIER, actor, randomUUID(), {
      type,
      lineId,
      version: 1,
      ...params
    });
  await out('SEAL', 'BAG', { seal: 'S888', proof: '封袋' });
  await out('COUNT', 'C01', { currency: '人民币', amount: '300', ref: '原点' });
  const original = await verifyDuty(f.db, actor);
  const revoke = async (revision, value) =>
    changeDuty(f.db, 'CASHIER', {
      revision,
      field: 'canHold',
      value,
      reason: '模拟失权',
      personId: actor.personId
    });
  const changed = await revoke(original.revision, false);
  try {
    const alerts = await syncAlerts(f.db, f.roots);
    assert.equal(alerts.filter((a) => a.level === 'URGENT').length, 2);
    await action(f, 'manager', id, 'T_OUT', { reason: '紧急钱物异常' });
    await action(f, 'manager', id, 'T_ASSIGN', { candidate: '早班收银' });
    const line = () =>
      f.db.line.findUniqueOrThrow({
        where: { roundId_id: { roundId: f.roots.CASHIER, id: 'C01' } }
      });
    const next = { ...actor, personId: '早班收银' };
    assert.equal((await line()).holder, actor.personId);
    await assert.rejects(
      action(f, next, id, 'T_TAKE', { take_C01: '290', take_BAG: 'S889' }),
      /封签/
    );
    assert.equal((await line()).holder, actor.personId);
    await action(f, next, id, 'T_TAKE', { take_C01: '290', take_BAG: 'S888' });
    assert.equal((await line()).holder, '早班收银');
    const auditView = await controlBoard(f.db, f.roots, 'audit');
    assert.doesNotMatch(JSON.stringify(auditView), /S888|30000|29000/);
    await action(f, 'audit', id, 'T_PASS');
    assert.ok(
      (await readRound(f.db, f.roots.CASHIER, next)).sheet.lines.some((l) =>
        l.id.startsWith('GAP-')
      )
    );
    assert.equal((await syncAlerts(f.db, f.roots)).length, 0);
  } finally {
    await revoke(changed.revision, true);
  }
});
test('店内核实和督导终核分离，退回只重办原点，首交不变', async (t) => {
  const f = await fixture(t),
    id = 'I-DAY-A07',
    emp = actorFor('OUT');
  await f.perform(id, 'I_WAIT', {
    owner: emp.personId,
    point: 'A12',
    minutes: '20',
    proof: '顾客在座'
  });
  await f.perform(id, 'I_FIX', { proof: '离座后查验' }, emp);
  const first = (await f.board()).rows.find(
    (r) => r.id === id
  ).firstSubmittedAt;
  const send = () =>
    f.perform(id, 'I_REFER', {
      A08: '正常',
      A12: '正常',
      A16: '正常',
      proof: '现场查看',
      visit: '本人到场'
    });
  await send();
  await action(f, 'audit', id, 'I_REJECT');
  await f.perform(id, 'I_FIX', { proof: '补核' }, emp);
  await send();
  await action(f, 'audit', id, 'I_FINAL');
  const item = (await f.board()).rows.find((r) => r.id === id);
  assert.equal(item.status, '已关闭');
  assert.equal(item.firstSubmittedAt, first);
  assert.equal(item.auditor, '区域督导');
});

test('店长暂停签核时人工入口拒绝，定时扫描仍可升级到督导', async (t) => {
  const f = await fixture(t),
    id = 'I-DAY-A01';
  await f.perform(id, 'I_WAIT', {
    point: '入口',
    proof: '待核',
    owner: actorFor('OUT').personId,
    minutes: '1'
  });
  const due = (await f.board()).rows.find((r) => r.id === id).dueAt;
  const actor = actorFor('SUPERVISOR', 'FLOOR');
  const setSign = (revision, value) =>
    changeDuty(f.db, 'FLOOR', {
      revision,
      field: 'canSign',
      value,
      reason: '模拟暂停签核',
      personId: actor.personId
    });
  const paused = await setSign((await verifyDuty(f.db, actor)).revision, false);
  try {
    await assert.rejects(f.board(), /授权/);
    await syncAlerts(f.db, f.roots, due + 1800000);
    const view = await controlBoard(f.db, f.roots, 'audit');
    assert.ok(
      view.alerts.some((a) => a.item === id && a.level === 'SUPERVISOR')
    );
  } finally {
    await setSign(paused.revision, true);
  }
});

test('督导只能查看送核或升级点位的已提交照片', async (t) => {
  const f = await fixture(t),
    id = 'I-DAY-A01',
    emp = actorFor('OUT');
  const photo = await f.photo(id, 'I_FAIL', 0, await img('red'));
  const view = () => previewPhoto(f.db, f.roots, photo, true);
  await f.perform(id, 'I_FAIL', {
    photo,
    point: '入口',
    proof: '需清理',
    owner: emp.personId,
    minutes: '10'
  });
  await assert.rejects(view(), /未找到/);
  const fixed = await f.photo(id, 'I_FIX', 1, await img('blue'), emp);
  await f.perform(id, 'I_FIX', { photo: fixed, proof: '已清理' }, emp);
  await f.perform(id, 'I_REFER', {
    photo: await f.photo(id, 'I_REFER', 2, await img('green')),
    proof: '现场核对',
    visit: '本人到场'
  });
  const row = (await controlBoard(f.db, f.roots, 'audit')).rows.find(
    (r) => r.id === id
  );
  assert.equal(row.trail[1].imageId, fixed);
  assert.equal((await view()).item, id);
  assert.equal(
    (await previewPhoto(f.db, f.roots, fixed, true)).person,
    emp.personId
  );
  const other = 'I-DAY-A02',
    unrelated = await f.photo(other, 'I_OK', 0, await img('cyan'));
  await f.perform(other, 'I_OK', { photo: unrelated, proof: '收银台正常' });
  await assert.rejects(previewPhoto(f.db, f.roots, unrelated, true), /未找到/);
});

test('同一轮恢复后再次失权产生新提醒，旧知悉记录保留', async (t) => {
  const f = await fixture(t),
    a = actorFor('OUT', 'CASHIER');
  let grant = await verifyDuty(f.db, a);
  async function set(value) {
    grant = await changeDuty(f.db, a.post, {
      personId: a.personId,
      revision: grant.revision,
      field: 'canHold',
      value,
      reason: '再次失权演练'
    });
    return (await syncAlerts(f.db, f.roots)).filter(
      (r) => r.recipient === '区域督导'
    );
  }
  try {
    const [one] = await set(false);
    assert.equal(one.level, 'URGENT');
    await ackAlert(f.db, f.roots, null, 'audit', one);
    assert.equal((await set(true)).length, 0);
    const [two] = await set(false);
    assert.notEqual(one.cycle, two.cycle);
    assert.equal(two.ackAt, null);
    assert.equal(
      await f.db.alert.count({
        where: {
          rootId: f.roots.FLOOR,
          recipient: one.recipient,
          ackAt: { not: null },
          resolvedAt: { not: null }
        }
      }),
      1
    );
  } finally {
    if (!grant.canHold) await set(true);
  }
});

import { registry } from './fieldwork.mjs';
import { dayMs } from './policies.mjs';
const registerOp = (
  f,
  operation,
  scope = 'manager',
  operationId = 'w-' + randomUUID()
) =>
  recordWork(
    f.db,
    f.roots,
    scope === 'manager' || scope === 'audit' ? null : actorFor('OUT'),
    scope,
    { operationId, operation }
  );
const config = {
  lineId: 'RULES',
  type: 'SET_RULES',
  version: 0,
  lead: 2,
  audit: 5,
  review: 8,
  final: 9,
  days: 3,
  reason: '演练缩短提醒'
};
test('配置按新事项生效，旧期限保留，权限、重复和版本冲突拦截', async (t) => {
  const f = await fixture(t),
    old = 'I-DAY-A01',
    id = 'I-DAY-A09',
    emp = actorFor('OUT');
  const args = {
    owner: emp.personId,
    point: '前台',
    minutes: '1',
    proof: '需复看'
  };
  await f.perform(old, 'I_WAIT', args);
  await assert.rejects(registerOp(f, config, 'audit'), /店长/);
  await assert.rejects(registerOp(f, config, f.roots.FLOOR), /店长/);
  await assert.rejects(registerOp(f, { ...config, audit: 2 }), /晚于/);
  const key = 'w-' + randomUUID();
  const send = () => registerOp(f, config, 'manager', key);
  assert.deepEqual(await send(), await send());
  await assert.rejects(registerOp(f, config), /更新/);
  await f.perform(id, 'I_WAIT', args);
  const rows = (await f.board()).rows;
  assert.equal(rows.find((r) => r.id === old).policy.revision, 0);
  const due = rows.find((r) => r.id === id).dueAt;
  const alerts = await syncAlerts(f.db, f.roots, due + 5 * 60000);
  assert.equal(alerts.filter((a) => a.item === old).length, 1);
  assert.equal(alerts.filter((a) => a.item === id).length, 3);
  await registerOp(f, { ...config, version: 1, review: 30 });
  await f.perform(
    id,
    'I_FIX',
    {
      proof: '已核',
      photo: await f.photo(id, 'I_FIX', 1, await img('tan'), emp)
    },
    emp
  );
  const item = (await f.board()).rows.find((r) => r.id === id);
  assert.equal(item.nextDue - item.submittedAt, 8 * 60000);
  const history = (await registry(f.db, f.roots, true)).entries.find(
    (e) => e.id === id
  );
  assert.equal(history.alerts.length, 3);
  assert.ok(history.alerts.every((a) => a.closed));
  assert.equal((await registry(f.db, f.roots)).history.length, 2);
});
test('复用同一张证据，封存拦截，延长可查，未结受保护，核验权限隔离', async (t) => {
  const f = await fixture(t),
    id = 'I-PEAK-P03';
  await registerOp(f, config);
  const ref = await f.photo(id, 'I_OK', 0, await img('orange'), null, true);
  await f.perform(id, 'I_OK', {
    count: '0',
    seats: '无',
    proof: '同景',
    photo: ref
  });
  await f.perform('I-PEAK-P04', 'I_OK', { proof: '同景引用', photo: ref });
  const pending = 'I-DAY-A01',
    other = await f.photo(pending, 'I_FAIL', 0, await img('red'));
  await f.perform(pending, 'I_FAIL', {
    photo: other,
    proof: '未核',
    minutes: '5',
    owner: actorFor('OUT').personId,
    point: '入口'
  });
  const list = async () => (await registry(f.db, f.roots)).evidence;
  const p = (await list()).find((p) => p.id === ref);
  assert.ok(p.intact);
  assert.equal(p.refs.length, 2);
  t.mock.method(Date, 'now', () => p.until);
  assert.equal((await list()).find((p) => p.id === ref).state, '到期封存');
  await assert.rejects(previewPhoto(f.db, f.roots, ref), /封存/);
  assert.equal((await list()).find((p) => p.id === other).state, '未结保护');
  assert.equal((await previewPhoto(f.db, f.roots, other)).item, pending);
  const op = {
    type: 'EXTEND',
    lineId: 'KEEP-' + ref,
    version: 0,
    days: 5,
    reason: '抽查原件'
  };
  await assert.rejects(registerOp(f, op, 'audit'), /店长/);
  await registerOp(f, op);
  await assert.rejects(registerOp(f, op), /刷新/);
  assert.equal(
    (await list()).find((p) => p.id === ref).until,
    p.until + 5 * dayMs
  );
  assert.equal((await previewPhoto(f.db, f.roots, ref)).item, id);
  await assert.rejects(previewPhoto(f.db, f.roots, ref, true), /未找到/);
});
test('相同岗位多次接管分案留痕，紧急商品与现金分别核查，督导摘要隐藏点数', async (t) => {
  const f = await fixture(t),
    id = 'T-CASHIER-0',
    actor = actorFor('OUT', 'CASHIER');
  const issue = (type, lineId, args) =>
    submit(f.db, f.roots.CASHIER, actor, randomUUID(), {
      type,
      lineId,
      version: 1,
      ...args
    });
  await issue('COUNT', 'C01', {
    currency: '人民币',
    amount: '300',
    ref: '内部流水'
  });
  await issue('STOCK_OUT', 'C04', {
    qty: '25',
    ref: '内部商品单',
    relation: '已核清'
  });
  await action(f, 'manager', id, 'T_OUT', { reason: '紧急钱物异常' });
  await action(f, 'manager', id, 'T_ASSIGN', { candidate: '早班收银' });
  await action(f, { ...actor, personId: '早班收银' }, id, 'T_TAKE', {
    take_C01: '287.65',
    take_C04: '23'
  });
  await action(f, 'audit', id, 'T_PASS');
  await action(f, 'manager', id, 'T_IN', { reason: '无人接班' });
  const full = await registry(f.db, f.roots);
  assert.equal(full.entries.length, 2);
  assert.match(JSON.stringify(full.entries), /287.65/);
  const audit = await registry(f.db, f.roots, true);
  assert.deepEqual(
    audit.entries
      .filter((e) => e.kind === '管理接管')
      .map((e) => e.status)
      .sort(),
    ['已复核', '待指派'].sort()
  );
  assert.doesNotMatch(JSON.stringify(audit), /287\.65|内部商品单|内部流水/);
});

import { office } from './fieldwork.mjs';
import { classify, baseTier } from './tiers.mjs';
const board5 = (f, scope) => office(f.db, f.roots, scope);
const command5 = (f, scope, operation, operationId = 'w-' + randomUUID()) =>
  office(f.db, f.roots, scope, { operation, operationId });
const perms = {
  lineId: 'TIERS',
  version: 0,
  type: 'TIERS',
  first: '50',
  second: '500',
  audit: true,
  finance: true,
  link: true,
  reason: '虚构演练'
};
test('分级金额按分计算，方向、临界值、实点差及未计价商品', () => {
  for (const [d, n] of [
    [-5000, 1],
    [5001, 2],
    [-50000, 2],
    [50001, 3]
  ])
    assert.equal(
      classify({ unit: '元', original: 60000, compared: 60000 + d }, baseTier)
        .level,
      n
    );
  assert.equal(
    classify(
      { unit: '元', original: 100, compared: 100, reference: 60000 },
      baseTier
    ).level,
    3
  );
  assert.equal(
    classify({ unit: '袋', original: 1, compared: 0 }, baseTier).amount,
    null
  );
});
for (const [v, priced] of [
  [4, false],
  [5, false],
  [5, true],
  [6, false],
  [6, true]
])
  test(
    '大额逐级、商品核价、财务对账及跨班追踪 V' +
      v +
      (priced ? ' 预先计价' : ''),
    async (t) => {
      const f = await fixture(t, v),
        m = actorFor('SUPERVISOR', 'CASHIER'),
        grant = await verifyDuty(f.db, m);
      const set = (revision, value) =>
        changeDuty(f.db, 'CASHIER', {
          revision,
          field: 'canApprove',
          personId: m.personId,
          reason: '审批演练',
          value
        });
      const enabled = await set(grant.revision, true);
      try {
        const config = (op) => command5(f, 'admin', { ...perms, ...op });
        await assert.rejects(command5(f, 'audit', perms), /管理员/);
        await assert.rejects(config({ second: '49' }), /递增/);
        await config({});
        const id = 'D0-C01',
          stock = 'D0-C07';
        const act = async (role, type, lineId, fields = {}) => {
          const who = actorFor(role, 'CASHIER'),
            k = f.roots.CASHIER;
          const v = await readRound(f.db, k, who);
          const a = v.actions.find(
            (x) => x.type === type && x.lineId === lineId
          );
          assert.ok(a, type + ' ' + lineId);
          const op = {
            type,
            version: a.version,
            ...(lineId ? { lineId } : {}),
            ...Object.fromEntries(
              a.fields.map((x) => [x.key, x.options?.[0] ?? '演练依据'])
            ),
            ...fields
          };
          return submit(f.db, k, who, randomUUID(), op, f.roots.FLOOR);
        };
        const out = (...args) => act('OUT', ...args),
          take = (...args) => act('IN', ...args);
        const price = {
          type: 'PRICE',
          lineId: 'PRICE-C07',
          price: '50.00',
          version: 0,
          unit: '罐',
          ...(v >= 6
            ? { origin: '调拨单', document: 'TEST-PRICE', days: 30 }
            : {}),
          proof: '虚构价表'
        };
        if (priced) await command5(f, 'admin', price);
        await out('COUNT', 'C01', { amount: '701' });
        await out('NO_BAG', 'BAG');
        for (const k of ['C02', 'C03']) await out('DESK', k);
        const goods = { C04: '25', C05: '12', C06: '16', C07: '23' };
        for (const [k, qty] of Object.entries(goods))
          await out('STOCK_OUT', k, { qty });
        await out('SEND');
        await take('COUNT', 'C01', { amount: '200' });
        await take('RECEIVE', 'C01', { amount: '200' });
        for (const k of ['C02', 'C03']) await take('CHECK_IN', k);
        for (const [k, qty] of Object.entries(goods))
          await take('STOCK_IN', k, { qty });
        await take('TAKE_BAG', 'BAG');
        await take('ACCEPT', '052');
        const approve = async (k) => {
          await take('GAP_SUBMIT', k, { recount: k === id ? '200' : '23' });
          await act('SUPERVISOR', 'GAP_LEAD', k);
        };
        await approve(id);
        if (v === 4) await approve(stock);
        const get = async (scope, k = id) => {
          const b = await board5(f, scope);
          const row = b.items.find((i) => i.id === 'F-' + k);
          assert.ok(row);
          const { version, lineVersion, round } = row;
          return {
            version,
            lineVersion,
            round,
            ruleVersion: b.rule.version,
            lineId: row.id,
            type: 'PASS',
            proof: '已核原凭据'
          };
        };
        if (v >= 5) {
          await take('GAP_SUBMIT', stock, { recount: '23' });
          if (!priced) {
            assert.equal(
              (await board5(f, 'finance')).items[0].status,
              '待核单价'
            );
            await assert.rejects(command5(f, 'finance', price), /管理员/);
            await assert.rejects(
              command5(f, 'admin', { ...price, price: '0' }),
              /单价/
            );
            await command5(f, 'admin', price);
          }
          const fn = async (fields, k = stock) => ({
            ...(await get('finance', k)),
            ...fields
          });
          const pay = async (fields, k) =>
            command5(f, 'finance', await fn(fields, k));
          if (!priced) {
            await assert.rejects(
              pay({ type: 'VALUE', priceVersion: 0 }),
              /价目/
            );
            await pay({ type: 'VALUE', priceVersion: 1 });
          }
          const sheet = await readRound(
            f.db,
            f.roots.CASHIER,
            actorFor('IN', 'CASHIER')
          );
          assert.doesNotMatch(JSON.stringify(sheet), /虚构价表|TEST-PRICE/);
          await command5(f, 'admin', { ...price, price: '800', version: 1 });
          await act('SUPERVISOR', 'GAP_LEAD', stock);
          const link = {
            type: 'LINK',
            unit: '罐',
            code: 'F-801',
            delta: '-1',
            amount: '-50.00'
          };
          await assert.rejects(pay({ ...link, amount: '-800' }), /冻结/);
          await pay(link);
          const match = {
            type: 'MATCH',
            unit: '罐',
            code: link.code,
            quantity: '-1',
            amount: '-50',
            outcome: '成功',
            receipt: 'R-801',
            minutes: 1
          };
          await assert.rejects(
            pay({ type: 'FINISH', code: link.code, receipt: 'R-801' }),
            /阶段/
          );
          await pay({ ...match, quantity: '1', amount: '50', code: 'F-901' });
          const finance = () => board5(f, 'finance');
          assert.deepEqual((await finance()).attempts[0].observed.reasons, [
            '单号不符',
            '金额不符',
            '数量不符'
          ]);
          const propose = (plan = '补正回执', k = stock) =>
            pay({ type: 'PROPOSE', cause: '录入有误', plan }, k);
          const review = async (type, k = stock) =>
            command5(f, 'audit', { ...(await get('audit', k)), type });
          if (v >= 6) {
            await assert.rejects(pay(match), /阶段/);
            await assert.rejects(
              pay({ type: 'VOID', code: link.code }),
              /阶段/
            );
            await propose();
            await assert.rejects(
              command5(f, 'finance', {
                ...(await get('audit', stock)),
                type: 'ACCEPT_PLAN'
              }),
              /权限/
            );
            await review('RETURN_PLAN');
            await propose();
            await review('ACCEPT_PLAN');
          }
          await pay({
            type: 'MATCH',
            code: link.code,
            outcome: '未收到',
            minutes: 5
          });
          const stale = await fn(match);
          await take('CARRY');
          await assert.rejects(command5(f, 'finance', stale), /班次/);
          await pay({ type: 'CHASE', minutes: 10 });
          if (v >= 6) {
            await propose();
            await review('ACCEPT_PLAN');
          }
          const op = await fn(match),
            key = 'w-' + randomUUID();
          const retry = () => command5(f, 'finance', op, key);
          const [a, b] = await Promise.all([retry(), retry()]);
          assert.deepEqual(a, b);
          assert.equal((await finance()).attempts.length, 4);
          await command5(f, 'audit', await get('audit'));
          await pay({ type: 'PASS' }, id);
          await pay(
            {
              type: 'LINK',
              unit: '元',
              code: 'F-802',
              delta: '-501',
              amount: '-501'
            },
            id
          );
          const cash = { ...match, unit: '元', code: 'F-802', amount: '-501' };
          await pay(cash, id);
          assert.match((await finance()).items[0].exception, /已占用/);
          if (v >= 6) {
            await propose('解除错单', id);
            await review('ACCEPT_PLAN', id);
            await assert.rejects(pay(cash, id), /阶段/);
            await pay({ type: 'VOID', code: cash.code }, id);
            cash.code = 'F-803';
            await pay(
              {
                type: 'LINK',
                code: cash.code,
                unit: '元',
                delta: '-501',
                amount: '-501'
              },
              id
            );
          }
          await pay({ ...cash, receipt: 'R-802' }, id);
          assert.ok(
            (await finance()).forms.filter((x) => x.state !== 'UNLINKED')
              .length === 2 &&
              (await finance()).forms.every(
                (x) =>
                  x.state === 'CONFIRMED' ||
                  (v >= 6 && x.code === 'F-802' && x.state === 'UNLINKED')
              )
          );
          assert.equal((await finance()).items.length, 0);
          if (v >= 6) {
            const forms = (await finance()).forms;
            assert.equal(
              forms.find((x) => x.code === 'F-802').adjustments.at(-1).label,
              '解除误关联'
            );
            assert.equal(
              forms.find((x) => x.code === 'F-803').adjustments,
              undefined
            );
            assert.equal(
              forms
                .find((x) => x.code === 'F-801')
                .adjustments.filter((x) => x.label === '督导退回调处').length,
              1
            );
          }
          return;
        }
        const first = await get('audit');
        await assert.rejects(command5(f, 'finance', first), /权限/);
        await config({ version: 1, first: '600', second: '800', audit: false });
        await assert.rejects(command5(f, 'audit', first), /授权/);
        assert.equal((await board5(f, 'audit')).items.length, 0);
        await config({ version: 2, first: '600', second: '800' });
        await command5(f, 'audit', { ...(await get('audit')), type: 'BACK' });
        await approve(id);
        await command5(f, 'audit', await get('audit'));
        const stale = await get('finance');
        await command5(f, 'audit', await get('audit', stock));
        await command5(f, 'finance', await get('finance', stock));
        await take('CARRY');
        await assert.rejects(command5(f, 'finance', stale), /班次/);
        await command5(f, 'finance', await get('finance'));
        const link = {
          ...(await get('finance')),
          type: 'LINK',
          delta: '-501.00',
          unit: '元',
          code: 'F-123'
        };
        await assert.rejects(
          command5(f, 'finance', { ...link, delta: '501' }),
          /方向/
        );
        const key = 'w-' + randomUUID();
        const send = () => command5(f, 'finance', link, key);
        const [a, b] = await Promise.all([send(), send()]);
        assert.deepEqual(a, b);
        const dup = {
          ...(await get('finance', stock)),
          type: 'LINK',
          delta: '-1',
          unit: '罐',
          code: 'f-123'
        };
        await assert.rejects(command5(f, 'finance', dup), /重复/);
        await command5(f, 'finance', {
          ...(await get('finance')),
          type: 'VOID',
          code: 'F-123'
        });
        await command5(f, 'finance', {
          ...link,
          ...(await get('finance')),
          type: 'LINK',
          code: 'F-124'
        });
        await command5(f, 'finance', {
          ...(await get('finance')),
          type: 'FINISH',
          code: 'F-124',
          receipt: 'R-123'
        });
        const ledger = await registry(f.db, f.roots, true);
        assert.equal(ledger.entries.filter((x) => x.open).length, 1);
        assert.doesNotMatch(JSON.stringify(ledger), /F-124|501\.00|R-123/);
        assert.deepEqual(
          (await board5(f, 'finance')).forms.map((x) => x.state).sort(),
          ['CONFIRMED', 'UNLINKED']
        );
      } finally {
        await set(enabled.revision, false);
      }
    }
  );
test('证据到期后申请、督导退回与归档锁定，未结与未到期均不可处置', async (t) => {
  const f = await fixture(t, 5),
    ref = await f.photo('I-DAY-A01', 'I_OK', 0, await img('red'));
  await f.perform('I-DAY-A01', 'I_OK', { proof: '正常', photo: ref });
  const pending = await f.photo('I-DAY-A06', 'I_FAIL', 0, await img('green'));
  await f.perform('I-DAY-A06', 'I_FAIL', {
    owner: actorFor('OUT').personId,
    minutes: '10',
    point: '东侧',
    proof: '复看',
    photo: pending
  });
  const entry = (await regional(f.db, f.roots)).stores[0].entries.find(
    (e) => e.key === 'main/X-I-DAY-A06'
  );
  assert.equal(entry.status, '待整改');
  assert.doesNotMatch(JSON.stringify(entry), /东侧|imageId|proof/);
  const op = {
    lineId: 'KEEP-' + ref,
    version: 0,
    type: 'ARCHIVE',
    proof: '演练归档'
  };
  await assert.rejects(command5(f, 'manager', op), /状态/);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 91 * dayMs);
  await assert.rejects(
    command5(f, 'manager', { ...op, lineId: 'KEEP-' + pending }),
    /状态/
  );
  await command5(f, 'manager', op);
  await assert.rejects(
    command5(f, 'manager', { ...op, version: 1, type: 'CONFIRM' }),
    /状态/
  );
  await command5(f, 'audit', { ...op, version: 1, type: 'REJECT' });
  await command5(f, 'manager', { ...op, version: 2 });
  await command5(f, 'audit', { ...op, version: 3, type: 'CONFIRM' });
  assert.equal((await board5(f, 'audit')).photos[0].status, '已归档');
  const archives = (await registry(f.db, f.roots, true)).entries.filter(
    (x) => x.kind === '证据归档'
  );
  assert.equal(archives.length, 1);
  assert.equal(archives[0].open, false);
  assert.deepEqual(
    archives[0].trail.map((e) => e.label),
    ['申请归档', '督导退回', '申请归档', '督导已归档']
  );
  await assert.rejects(previewPhoto(f.db, f.roots, ref), /封存/);
  await assert.rejects(
    registerOp(f, {
      lineId: op.lineId,
      type: 'EXTEND',
      version: 4,
      days: 5,
      reason: '不可延期'
    }),
    /归档/
  );
  const destroy = (scope, version, type) =>
    command5(f, scope, { ...op, version, type: 'DESTROY_' + type });
  await assert.rejects(destroy('audit', 4, 'APPROVE'), /状态/);
  await destroy('manager', 4, 'REQUEST');
  await assert.rejects(destroy('manager', 5, 'APPROVE'), /状态/);
  const track = {
    lineId: 'X-' + op.lineId,
    type: 'FOLLOW',
    version: 0,
    proof: '复核历史引用',
    minutes: 10
  };
  await command5(f, 'audit', track);
  await assert.rejects(destroy('audit', 5, 'APPROVE'), /状态/);
  await destroy('audit', 5, 'REJECT');
  await assert.rejects(destroy('manager', 6, 'REQUEST'), /状态/);
  await command5(f, 'audit', { ...track, type: 'RESOLVE', version: 1 });
  await destroy('manager', 6, 'REQUEST');
  await destroy('audit', 7, 'APPROVE');
  assert.equal((await board5(f, 'manager')).photos[0].status, '已批准待销毁');
  await assert.rejects(previewPhoto(f.db, f.roots, ref), /封存/);
  assert.equal(await f.db.evidence.count({ where: { id: ref } }), 1);
});
test('督导跟进到期去重，未结不销项，关单后需另核销', async (t) => {
  const f = await fixture(t, 4),
    id = 'T-FLOOR-0';
  await action(f, 'manager', id, 'T_IN');
  const row = async () =>
    (await registry(f.db, f.roots, true)).entries.find((e) => e.id === id);
  const op = {
    lineId: (await row()).trackId,
    type: 'FOLLOW',
    proof: '督办',
    minutes: 1,
    version: 0
  };
  await command5(f, 'audit', op);
  const due = (await row()).follow[0].due;
  const tick = async () =>
    (await syncAlerts(f.db, f.roots, due + 1)).filter(
      (a) => a.item === op.lineId
    );
  await tick();
  assert.equal((await tick()).length, 1);
  const close = { ...op, type: 'RESOLVE', version: 1 };
  await assert.rejects(command5(f, 'audit', close), /状态/);
  await action(f, 'manager', id, 'T_ASSIGN', { candidate: '早班外场' });
  await action(f, actorFor('IN', 'FLOOR', 1), id, 'T_TAKE');
  await action(f, 'audit', id, 'T_PASS');
  assert.ok((await row()).tracking);
  await command5(f, 'audit', close);
  assert.equal((await row()).tracking, false);
});

test('应急接管二级差异只经店长和督导，财务仅关联，不得越权改档', async (t) => {
  const f = await fixture(t, 4),
    id = 'T-CASHIER-0',
    m = actorFor('SUPERVISOR', 'CASHIER'),
    actor = actorFor('OUT', 'CASHIER');
  const grant = await verifyDuty(f.db, m);
  const set = (revision, value) =>
    changeDuty(f.db, 'CASHIER', {
      revision,
      field: 'canApprove',
      personId: m.personId,
      reason: '演练二级',
      value
    });
  const enabled = await set(grant.revision, true);
  try {
    await command5(f, 'admin', { ...perms, finance: false, first: '25' });
    await submit(f.db, f.roots.CASHIER, actor, randomUUID(), {
      type: 'COUNT',
      version: 1,
      lineId: 'C01',
      currency: '人民币',
      amount: '300',
      ref: '原始记录'
    });
    await action(f, 'manager', id, 'T_OUT', { reason: '紧急钱物异常' });
    await action(f, 'manager', id, 'T_ASSIGN', { candidate: '早班收银' });
    const candidate = { ...actor, personId: '早班收银' };
    await action(f, candidate, id, 'T_TAKE', { take_C01: '270' });
    await action(f, 'audit', id, 'T_PASS');
    const step = async (who, type, fields) => {
      const sheet = await readRound(f.db, f.roots.CASHIER, who);
      const a = sheet.actions.find((x) => x.type === type);
      assert.ok(a);
      await submit(
        f.db,
        f.roots.CASHIER,
        who,
        randomUUID(),
        { type, lineId: a.lineId, version: a.version, ...fields },
        f.roots.FLOOR
      );
    };
    await step(candidate, 'GAP_SUBMIT', {
      recount: '270',
      reason: '重核保管',
      proof: '复点单',
      proposal: '核实差额'
    });
    await step(m, 'GAP_LEAD', { proof: '核对完成' });
    assert.equal((await board5(f, 'finance')).items.length, 0);
    const [item] = (await board5(f, 'audit')).items;
    assert.match(item.tier, /二级/);
    const pass = {
      type: 'PASS',
      lineId: item.id,
      version: item.version,
      round: item.round,
      lineVersion: item.lineVersion,
      proof: '核过',
      ruleVersion: 1
    };
    await assert.rejects(command5(f, 'audit', { ...pass, level: 1 }), /字段/);
    await command5(f, 'audit', pass);
    assert.equal((await board5(f, 'finance')).items[0].status, '待关联处理单');
  } finally {
    await set(enabled.revision, false);
  }
});

import { inComparison } from './duties.mjs';
import { regional } from './regional.mjs';
import { valueGap } from './valuation.mjs';
test('商品分级按最大差值，净额使用应存，原单位不可混用', () => {
  const g = {
    source: 'C07',
    unit: '罐',
    original: 22,
    reference: 24,
    compared: 25
  };
  g.tier = classify(g, baseTier);
  const price = { sku: 'C07', unit: '罐', price: 1667, version: 1 };
  assert.throws(() => valueGap(g, { ...price, unit: '袋' }), /原单位/);
  valueGap(g, price);
  assert.equal(g.valuation.cents, 1667);
  assert.equal(g.tier.amount, 5001);
  assert.equal(g.tier.level, 2);
});
test('跨店同号事项隔离、仅本店督导能追踪，区域不返回原始证明', async (t) => {
  const a = await fixture(t, 5),
    b = await inComparison(() => fixture(t, 5));
  const start = (f) => action(f, 'manager', 'T-FLOOR-0', 'T_IN');
  await Promise.all([start(a), inComparison(() => start(b))]);
  await assert.rejects(registry(a.db, b.roots, true), /轮次/);
  const report = (body) => regional(a.db, a.roots, b.roots, body);
  const get = async () =>
    (await report()).stores.map((s) =>
      s.entries.find((e) => e.kind === '管理接管')
    );
  const [x, y] = await get();
  assert.notEqual(x.key, y.key);
  const op = {
    operationId: 'w-' + randomUUID(),
    key: y.key,
    operation: { type: 'FOLLOW', minutes: 1, version: 0, proof: '模拟受限资料' }
  };
  await assert.rejects(
    report({ ...op, key: 'other/' + y.key.split('/')[1] }),
    /授权/
  );
  await assert.rejects(
    report({ ...op, operation: { ...op.operation, type: 'PASS' } }),
    /追踪/
  );
  await report(op);
  const [first, second] = await get();
  assert.equal(first.tracking, false);
  assert.equal(second.tracking, true);
  assert.doesNotMatch(JSON.stringify(second), /模拟受限资料|detail|imageId/);
});

test('价目来源、本店有效期、停用和过期均阻止后续核价', async (t) => {
  const f = await fixture(t, 6);
  const op = {
    lineId: 'PRICE-C04',
    version: 0,
    type: 'PRICE',
    price: '32.15',
    unit: '包',
    proof: '验收参考价',
    origin: '核定价表',
    document: 'sku-101',
    days: 1
  };
  const change = (x) => command5(f, 'admin', { ...op, ...x });
  await assert.rejects(change({ document: '' }), /来源/);
  await assert.rejects(change({ days: 366 }), /有效/);
  await change({});
  const first = (await board5(f, 'admin')).catalog[0];
  assert.equal(first.history[0].document, 'SKU-101');
  await command5(f, 'admin', {
    type: 'STOP_PRICE',
    unit: '包',
    proof: '旧价作废',
    lineId: op.lineId,
    version: 1
  });
  assert.equal((await board5(f, 'admin')).catalog[0].active, false);
  await assert.rejects(change({ version: 1 }), /版本/);
  await change({ version: 2, price: '31' });
  const [updated] = (await board5(f, 'admin')).catalog;
  const now = updated.history[0].until;
  t.mock.method(Date, 'now', () => now);
  assert.equal((await board5(f, 'admin')).catalog[0].active, false);
});

test('第六版到期销毁仅清除本组新图，审批与销毁回执原子留存，同请求重试不重复', async (t) => {
  const f = await fixture(t, 6);
  const id = await f.photo('I-DAY-A01', 'I_OK', 0, await img('orange'));
  await f.perform('I-DAY-A01', 'I_OK', { photo: id, proof: '演练正常' });
  assert.ok((await previewPhoto(f.db, f.roots, id)).image);
  const payload = () =>
    f.db.evidencePayload.findUniqueOrThrow({ where: { id } });
  const bytes = (await payload()).image.length;
  assert.ok(bytes > 0);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 91 * dayMs);
  const op = { lineId: 'KEEP-' + id, proof: '演练核对' };
  const run = (scope, type, version, extra = {}, key) =>
    command5(f, scope, { ...op, type, version, ...extra }, key);
  const confirm = id.slice(-8);
  const execute = (version, code = confirm, scope = 'admin', key) =>
    run(scope, 'DESTROY_EXECUTE', version, { confirm: code }, key);
  await assert.rejects(execute(0), /状态/);
  await run('manager', 'ARCHIVE', 0);
  await run('audit', 'CONFIRM', 1);
  await run('manager', 'DESTROY_REQUEST', 2);
  await assert.rejects(execute(3), /状态/);
  await run('audit', 'DESTROY_APPROVE', 3);
  await assert.rejects(execute(4, '错误编号'), /末八位/);
  await assert.rejects(execute(4, confirm, 'audit'), /状态/);
  assert.equal((await payload()).image.length, bytes);
  const rollback = f.db.$extends({
    query: {
      workEvent: {
        create() {
          throw new Error('模拟审计写入失败');
        }
      }
    }
  });
  await assert.rejects(
    command5({ ...f, db: rollback }, 'admin', {
      ...op,
      type: 'DESTROY_EXECUTE',
      confirm,
      version: 4
    }),
    /审计写入失败/
  );
  assert.equal((await payload()).image.length, bytes);
  const key = 'w-' + randomUUID();
  const both = await Promise.all([
    execute(4, confirm, 'admin', key),
    execute(4, confirm, 'admin', key)
  ]);
  assert.deepEqual(both[0], both[1]);
  await assert.rejects(execute(4), /状态/);
  assert.equal((await payload()).image, null);
  const original = await f.db.evidence.findUniqueOrThrow({ where: { id } });
  assert.equal(original.image.length, 0);
  const [row] = (await board5(f, 'admin')).photos;
  assert.equal(row.status, '已销毁');
  assert.equal(row.audit.operationId, key);
  assert.equal(row.audit.bytes, bytes);
  assert.equal(row.audit.digest, original.digest);
  assert.equal(row.audit.approvedBy, '区域督导');
  assert.deepEqual(row.audit.references, ['I-DAY-A01']);
  await assert.rejects(previewPhoto(f.db, f.roots, id), /封存/);
});
test('对照店默认无权限，授权区分只读、追踪和复核，撤权和到期立即生效', async (t) => {
  const a = await fixture(t, 6),
    b = await inComparison(() => fixture(t, 6));
  const report = (body) => regional(a.db, a.roots, b.roots, body);
  await inComparison(() => action(b, 'manager', 'T-FLOOR-0', 'T_IN'));
  const grant = (level, version) =>
    inComparison(() =>
      command5(b, 'admin', {
        lineId: 'REGION',
        type: 'GRANT',
        level,
        days: 1,
        version,
        proof: '演练区域分工'
      })
    );
  assert.equal((await report()).stores.length, 1);
  await grant('VIEW', 0);
  const second = (await report()).stores[1];
  const entry = second.entries.find((e) => e.kind === '管理接管');
  const request = {
    operationId: 'w-' + randomUUID(),
    key: entry.key,
    operation: { type: 'FOLLOW', version: 0, proof: '核实值守', minutes: 5 }
  };
  await assert.rejects(report(request), /授权/);
  await grant('TRACK', 1);
  await assert.rejects(report({ ...request, grantVersion: 1 }), /权限/);
  await report({ ...request, grantVersion: 2 });
  await assert.rejects(
    inComparison(() => board5(b, 'audit')),
    /授权/
  );
  await grant('REVIEW', 2);
  await inComparison(() => board5(b, 'audit'));
  await grant('NONE', 3);
  assert.equal((await report()).stores.length, 1);
  await assert.rejects(report(request), /授权/);
  await assert.rejects(
    inComparison(() => registry(b.db, b.roots, true)),
    /授权/
  );
  await grant('TRACK', 4);
  const until = (await inComparison(() => board5(b, 'admin'))).grant.until;
  t.mock.method(Date, 'now', () => until);
  assert.equal((await report()).stores.length, 1);
});
test('追踪超期仅升级一次，管理员响应后仍要结原单、督导销项，另支持主动升级', async (t) => {
  const f = await fixture(t, 6),
    id = 'T-FLOOR-0';
  await action(f, 'manager', id, 'T_IN');
  const row = async () =>
    (await registry(f.db, f.roots, true)).entries.find((e) => e.id === id);
  const track = async (scope, type) => {
    const x = await row();
    return command5(f, scope, {
      lineId: x.trackId,
      version: x.version,
      type,
      proof: '虚构催办',
      minutes: 1
    });
  };
  await track('audit', 'FOLLOW');
  const due = (await row()).follow.at(-1).due;
  const now = due + 1000;
  t.mock.method(Date, 'now', () => now);
  await Promise.all([syncAlerts(f.db, f.roots), syncAlerts(f.db, f.roots)]);
  assert.equal((await row()).version, 2);
  assert.equal((await board5(f, 'admin')).escalations.length, 1);
  await assert.rejects(track('audit', 'ADMIN_REPLY'), /状态/);
  await assert.rejects(track('audit', 'FOLLOW'), /状态/);
  await track('admin', 'ADMIN_REPLY');
  await assert.rejects(track('audit', 'RESOLVE'), /状态/);
  await track('audit', 'ESCALATE');
  await action(f, 'manager', id, 'T_ASSIGN', { candidate: '早班外场' });
  await action(f, actorFor('IN', 'FLOOR', 1), id, 'T_TAKE');
  await action(f, 'audit', id, 'T_PASS');
  await assert.rejects(track('audit', 'RESOLVE'), /状态/);
  await track('admin', 'ADMIN_REPLY');
  await track('audit', 'RESOLVE');
  assert.equal((await row()).tracking, false);
  assert.equal((await board5(f, 'admin')).escalations.length, 0);
});
