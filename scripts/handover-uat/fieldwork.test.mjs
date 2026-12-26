import { randomUUID } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, actorFor, initialize, readRound, submit } from './floor.mjs';
import {
  inspectionBoard,
  employeeQueue,
  recordWork,
  fieldLookup
} from './fieldwork.mjs';
async function setup(t) {
  const db = connect(),
    roots = { FLOOR: randomUUID(), BAR: randomUUID(), CASHIER: randomUUID() };
  t.after(() => db.$disconnect());
  for (const [post, id] of Object.entries(roots))
    await initialize(db, id, post, true, 1);
  const board = async () => (await inspectionBoard(db, roots)).rows;
  const queue = (person) =>
    employeeQueue(db, roots, person, roots[person.post]);
  async function act(id, type, fields = {}, person = null) {
    const rows = person ? await queue(person) : await board();
    const row = rows.find((r) => r.id === id);
    const a = row?.actions.find((x) => x.type === type);
    assert.ok(a, id + ' ' + type);
    const operation = { type, lineId: id, version: a.version };
    for (const f of a.fields)
      operation[f.key] =
        f.options?.[0] ??
        {
          minutes: '25',
          count: '0',
          load: '55',
          seats: '无',
          photo: randomUUID()
        }[f.key] ??
        '演练情况';
    const body = {
      operationId: 'w-' + randomUUID(),
      operation: { ...operation, ...fields }
    };
    const send = () =>
      recordWork(
        db,
        roots,
        person,
        person ? roots[person.post] : 'manager',
        body
      );
    return { body, send, receipt: await send() };
  }
  return { db, roots, board, queue, act };
}
test('日检、高峰、夜巡独立计数，核验覆盖和跨轮凭据，宣传例外', async (t) => {
  const { act, board } = await setup(t);
  const rows = await board();
  assert.equal(rows.length, 31);
  assert.equal(rows.filter((r) => r.photo).length, 20);
  await assert.rejects(act('I-DAY-A07', 'I_OK', { A16: '未核' }), /异常/);
  await assert.rejects(
    act('I-PEAK-P06', 'I_OK', { fan: '未开启', load: '50' }),
    /异常/
  );
  await assert.rejects(act('I-PEAK-P03', 'I_OK', { count: '2' }), /数量/);
  await assert.rejects(act('I-NIGHT-P05', 'I_OK', { count: '6' }), /异常/);
  await act(rows[0].id, 'I_OK', { photo: 'DAY-001' });
  await assert.rejects(
    act('I-NIGHT-P02', 'I_OK', { photo: 'day-001' }),
    /其他轮次/
  );
  for (const row of rows.slice(1))
    await act(row.id, row.code === 'P11' ? 'I_SKIP' : 'I_OK');
  assert.equal((await board()).filter((r) => r.status === '正常').length, 30);
  assert.equal((await board()).at(-1).status, '不适用');
});
test('异常按人处理、幂等、退回、观察、到场通过，冻结原期限和首交', async (t) => {
  const { act, db, roots, queue, board } = await setup(t);
  const id = 'I-DAY-A04',
    person = actorFor('OUT', 'BAR');
  const item = async () => (await board()).find((r) => r.id === id);
  await act(id, 'I_FAIL', { owner: person.personId });
  const due = (await item()).dueAt;
  assert.equal((await queue(actorFor('IN', 'BAR'))).length, 0);
  const fix = await act(id, 'I_FIX', {}, person);
  assert.deepEqual(await fix.send(), fix.receipt);
  assert.deepEqual(
    await fieldLookup(db, roots, person, roots.BAR, fix.body.operationId),
    fix.receipt
  );
  const first = (await item()).firstSubmittedAt;
  await act(id, 'I_RETURN');
  await act(id, 'I_FIX', {}, person);
  await act(id, 'I_OBSERVE');
  assert.equal((await item()).open, true);
  await assert.rejects(act(id, 'I_PASS', { visit: '只有照片' }), /选项/);
  await act(id, 'I_PASS');
  const r = await item();
  assert.equal(r.dueAt, due);
  assert.equal(r.firstSubmittedAt, first);
  assert.equal(r.attempt, 2);
  assert.equal(r.status, '已关闭');
  assert.equal(r.result, '待整改');
  assert.equal(r.trail.length, 6);
  assert.equal(
    (await queue(person)).some((r) => r.id === id),
    false
  );
});
test('未核点位指派与改派只发给本人，越岗写入失败', async (t) => {
  const { act, queue, roots, db } = await setup(t),
    id = 'I-PEAK-P04';
  const person = actorFor('OUT'),
    next = actorFor('IN');
  await act(id, 'I_WAIT', { owner: person.personId });
  await act(id, 'I_ASSIGN', { owner: next.personId });
  assert.equal(
    (await queue(person)).some((r) => r.id === id),
    false
  );
  const task = (await queue(next))[0];
  assert.equal(task.id, id);
  await assert.rejects(
    recordWork(db, roots, person, roots.FLOOR, {
      operationId: 'w-' + randomUUID(),
      operation: { type: 'I_FIX', lineId: id, version: 2 }
    }),
    /无权/
  );
  await act(id, 'I_FIX', {}, next);
  await act(id, 'I_PASS');
});

const bar = actorFor('OUT', 'BAR'),
  floor = actorFor('OUT'),
  night = actorFor('IN'),
  cup = 'D-027-2';
const take = { target: 'B06', portion: '027-2' };
const line = async (f, id = '027-2') =>
  (await readRound(f.db, f.roots.BAR, bar)).sheet.lines.find(
    (l) => l.id === id
  );
async function regular(f, actor, type, lineId, fields = {}) {
  const scope = f.roots[actor.post];
  const view = await readRound(f.db, scope, actor);
  const action = view.actions.find(
    (a) => a.type === type && a.lineId === lineId
  );
  assert.ok(action, type + ' ' + lineId);
  const defaults = Object.fromEntries(
    action.fields.map((k) => [
      k.key,
      k.options?.[0] ?? (k.key === 'minutes' ? '20' : '演练依据')
    ])
  );
  return submit(
    f.db,
    scope,
    actor,
    randomUUID(),
    {
      type,
      version: action.version,
      ...(lineId ? { lineId } : {}),
      ...defaults,
      ...fields
    },
    f.roots.FLOOR
  );
}
test('出品不转责，两名外场争取同一杯仅一人成功，换位和幂等送达', async (t) => {
  const f = await setup(t);
  await f.act(cup, 'D_OFFER', {}, bar);
  assert.equal((await line(f)).holder, bar.personId);
  assert.equal((await f.queue(actorFor('IN', 'CASHIER'))).length, 0);
  await assert.rejects(
    f.act(cup, 'D_TAKE', { ...take, portion: '027-3' }, floor),
    /份次/
  );
  const version = (await line(f)).version;
  const winners = await Promise.allSettled(
    [floor, night].map((a) =>
      recordWork(f.db, f.roots, a, f.roots.FLOOR, {
        operationId: 'w-' + randomUUID(),
        operation: {
          type: 'D_TAKE',
          version,
          lineId: cup,
          ...take,
          proof: '已实取'
        }
      })
    )
  );
  assert.equal(winners.filter((x) => x.status === 'fulfilled').length, 1);
  const courier = (await line(f)).holder === night.personId ? night : floor;
  const stale = (await line(f)).version;
  assert.ok(
    !(await readRound(f.db, f.roots.BAR, bar)).actions.some(
      (x) => x.lineId === '027-2'
    )
  );
  await f.act(cup, 'D_MOVE', { target: 'A16' }, courier);
  await assert.rejects(
    recordWork(f.db, f.roots, courier, f.roots.FLOOR, {
      operationId: 'w-' + randomUUID(),
      operation: {
        type: 'D_DELIVER',
        lineId: cup,
        version: stale,
        target: 'B06',
        proof: '原位置'
      }
    }),
    /变化/
  );
  await assert.rejects(
    f.act(cup, 'D_DELIVER', { target: 'B06' }, courier),
    /机号/
  );
  const done = await f.act(cup, 'D_DELIVER', { target: 'A16' }, courier);
  assert.deepEqual(await done.send(), done.receipt);
  assert.ok((await line(f)).completedAt);
  assert.equal((await line(f)).holder, undefined);
  assert.equal((await f.queue(courier)).length, 0);
});
test('实取后跨班点交、异常退回需吧员实收，按原份补做', async (t) => {
  const f = await setup(t);
  await f.act(cup, 'D_OFFER', {}, bar);
  await f.act(cup, 'D_TAKE', take, floor);
  await f.act(cup, 'D_HAND', {}, floor);
  assert.equal((await line(f)).holder, floor.personId);
  await f.act(cup, 'D_ACCEPT', { target: 'B06' }, night);
  assert.equal((await line(f)).holder, night.personId);
  await f.act(cup, 'D_RETURN', { reason: '杯盖破损' }, night);
  assert.equal((await line(f)).holder, night.personId);
  assert.equal((await f.queue(night))[0].actions.length, 0);
  await f.act(cup, 'D_RECEIVE', { portion: '027-2' }, bar);
  assert.equal((await line(f)).holder, bar.personId);
  assert.ok((await line(f)).paused);
  await regular(f, bar, 'REMAKE', '027-2');
  assert.equal((await line(f)).remakes, 1);
  assert.equal((await line(f)).holder, undefined);
  await regular(f, bar, 'MAKE', '027-2');
  await regular(f, bar, 'MAKE', '027-2');
  await f.act(cup, 'D_OFFER', {}, bar);
  await f.act(cup, 'D_WITHDRAW', {}, bar);
  assert.equal((await line(f)).holder, bar.personId);
  assert.equal((await f.queue(floor)).length, 0);
});
test('吧员换班不重复交外场在手实物，退杯回到最新吧员', async (t) => {
  const f = await setup(t),
    receiver = actorFor('IN', 'BAR');
  await f.act(cup, 'D_OFFER', {}, bar);
  await f.act(cup, 'D_TAKE', take, floor);
  await regular(f, bar, 'BATCH', '031', { qty: '40' });
  await regular(f, bar, 'SEND');
  await regular(f, receiver, 'ACCEPT', '027-3');
  await regular(f, receiver, 'ACCEPT', '031-1');
  await regular(f, receiver, 'CHECK_IN', '031');
  const child = (await regular(f, receiver, 'CARRY')).changes.following;
  await f.act(cup, 'D_RETURN', {}, floor);
  const successor = actorFor('OUT', 'BAR', 1);
  const handback = await employeeQueue(f.db, f.roots, successor, child);
  const action = handback.find((x) => x.id === cup).actions[0];
  assert.equal(action.type, 'D_RECEIVE');
  await recordWork(f.db, f.roots, successor, child, {
    operationId: 'w-' + randomUUID(),
    operation: {
      type: 'D_RECEIVE',
      lineId: cup,
      version: action.version,
      portion: '027-2',
      proof: '现场实收'
    }
  });
  assert.equal(
    (await readRound(f.db, child, actorFor('OUT', 'BAR', 1))).sheet.lines.find(
      (l) => l.id === '027-2'
    ).holder,
    receiver.personId
  );
});

import { checks } from './inspections.mjs';
test('上海零点重新生成三轮，前夜遗留保留原日期、截止与回查', () => {
  const day = '2026-12-23',
    now = Date.parse('2026-12-24T00:01:00+08:00');
  const rows = checks({
    day,
    now,
    latest: { BAR: {}, FLOOR: {}, CASHIER: {} },
    actor: actorFor('SUPERVISOR'),
    events: [
      {
        item: 'I-NIGHT-P07',
        version: 1,
        personId: '值班经理',
        snapshot: {
          day,
          status: '待复看',
          owner: '夜班外场',
          dueAt: now + 90000,
          observedAt: now - 120000
        },
        operation: { proof: '在用机位待复看' },
        acceptedAt: new Date(now - 120000)
      }
    ]
  });
  const old = rows.find((r) => r.id === 'I-NIGHT-P07');
  assert.equal(old.open, true);
  assert.equal(old.endAt, now - 60000);
  assert.equal(old.window, '时段内登记');
  assert.equal(
    rows.filter((r) => r.day === '2026-12-24' && r.status === '未检查').length,
    31
  );
  assert.equal(
    rows.find((r) => r.id === 'I-NIGHT-P07-2026-12-24').window,
    '尚未开始'
  );
});
test('跨岗回执落库失败，实取与保管变更一并回滚', async (t) => {
  const f = await setup(t);
  await f.act(cup, 'D_OFFER', {}, bar);
  const original = await line(f);
  const failed = {
    $transaction: (fn) =>
      f.db.$transaction((tx) =>
        fn(
          new Proxy(tx, {
            get(obj, key) {
              if (key !== 'workEvent') return obj[key];
              return new Proxy(obj.workEvent, {
                get(w, k) {
                  return k === 'create'
                    ? () => {
                        throw Error('回执失败');
                      }
                    : w[k];
                }
              });
            }
          })
        )
      )
  };
  await assert.rejects(
    recordWork(failed, f.roots, floor, f.roots.FLOOR, {
      operationId: 'w-' + randomUUID(),
      operation: {
        ...take,
        type: 'D_TAKE',
        lineId: cup,
        proof: '演练',
        version: original.version
      }
    }),
    /回执失败/
  );
  assert.deepEqual(await line(f), original);
});

test('在途杯阻止原持有人退出班次，实接后新一班可按原份次送达', async (t) => {
  const f = await setup(t);
  await f.act(cup, 'D_OFFER', {}, bar);
  await f.act(cup, 'D_TAKE', take, floor);
  await regular(f, floor, 'REPORT', 'A08');
  await regular(f, floor, 'DEFER', 'A08');
  await regular(f, floor, 'ZONE', 'F00');
  for (const tag of ['G01', 'G02', 'G03'])
    await regular(f, floor, 'LOCATE', tag, { tag });
  for (const id of ['F-A08', 'F-A12', 'F-A16', 'F-CLEAN', 'F-Z'])
    await regular(f, floor, 'INSPECT', id);
  await regular(f, floor, 'SEND');
  const view = await readRound(f.db, f.roots.FLOOR, night);
  for (const a of view.actions.filter((a) =>
    ['ACCEPT', 'CHECK_IN'].includes(a.type)
  ))
    await regular(f, night, a.type, a.lineId);
  await regular(f, night, 'COMPLETE', 'A12');
  await regular(f, actorFor('SUPERVISOR'), 'SIGN');
  await assert.rejects(regular(f, night, 'CARRY'), /在手/);
  await f.act(cup, 'D_HAND', {}, floor);
  await assert.rejects(regular(f, night, 'CARRY'), /在手/);
  await f.act(cup, 'D_ACCEPT', { target: 'B06' }, night);
  const next = (await regular(f, night, 'CARRY')).changes.following;
  const successor = actorFor('OUT', 'FLOOR', 1);
  const task = (await employeeQueue(f.db, f.roots, successor, next)).find(
    (x) => x.id === cup
  );
  assert.equal(task.holder, night.personId);
  await recordWork(f.db, f.roots, successor, next, {
    operationId: 'w-' + randomUUID(),
    operation: {
      type: 'D_DELIVER',
      lineId: cup,
      target: 'B06',
      proof: '交班后送达',
      version: task.actions[0].version
    }
  });
  assert.ok((await line(f)).completedAt);
});
