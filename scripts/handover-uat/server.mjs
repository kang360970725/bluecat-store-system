import { inComparison } from './duties.mjs';
import { regional } from './regional.mjs';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyDuty, listDuties, changeDuty } from './duties.mjs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  connect,
  Fault,
  initialize,
  actorFor,
  readRound,
  portionSummary,
  submit,
  lookup
} from './floor.mjs';
import {
  office,
  registry,
  controlBoard,
  uploadEvidence,
  previewPhoto,
  syncAlerts,
  ackAlert,
  inspectionBoard,
  employeeWork,
  recordWork,
  fieldLookup
} from './fieldwork.mjs';
import { oversight } from './manager.mjs';
import { root } from './mysql.mjs';

const api = '/api/acceptance/floor';
async function body(req, limit = 8192) {
  let text = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    text += chunk;
    if (text.length > limit) throw new Fault(413, '请求过长');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Fault(400, '请求格式错误');
  }
}
export async function serve(
  db,
  rootId,
  port = 0,
  operator = randomUUID(),
  full = true
) {
  const server = createServer();
  let comparison, pending;
  const comparisonId =
    'cmp-' + createHash('sha256').update(rootId).digest('hex').slice(0, 24);
  async function enable() {
    if (!pending)
      pending = inComparison(() => desk(comparisonId, randomUUID())).catch(
        (e) => {
          pending = undefined;
          throw e;
        }
      );
    comparison = await pending;
  }
  async function desk(id, operator) {
    const roots = {
      FLOOR: id,
      CASHIER: 'cash-' + id.slice(-31),
      BAR: 'bar-' + id.slice(-32)
    };
    const codes = new Map();
    let misses = 0,
      resetAt = 0;
    async function assignment(data) {
      const { role, post = 'FLOOR', shift = 0 } = data ?? {};
      if (
        typeof post !== 'string' ||
        !Object.hasOwn(roots, post) ||
        !Number.isSafeInteger(shift) ||
        shift < 0 ||
        shift > 1000
      )
        throw new Fault(403, '岗位或轮次无效');
      let round = await db.round.findUnique({ where: { id: roots[post] } });
      for (let i = 0; i < shift && round; i++)
        round = await db.round.findUnique({ where: { previousId: round.id } });
      // A session follows the actual assignment. A client cannot choose the employee.
      const candidate = actorFor(role, post, shift);
      if (round && role === 'IN') candidate.personId = round.incoming;
      if (round && role === 'OUT') candidate.personId = round.outgoing;
      const actor = await verifyDuty(db, candidate);
      if (
        !round ||
        round.post !== post ||
        round.shiftNo !== shift ||
        round.storeId !== actor.storeId ||
        (role === 'OUT' && round.outgoing !== actor.personId) ||
        (role === 'IN' && round.incoming !== actor.personId)
      )
        throw new Fault(403, '当前班次没有该岗位授权');
      return { actor, roundId: round.id, shift };
    }
    for (const [post, key] of Object.entries(roots))
      await initialize(db, key, post, full, full ? 6 : 3);
    const sessions = new Map();
    const handle = async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      try {
        const host = '127.0.0.1:' + server.address().port;
        if (
          req.headers.host !== host ||
          (req.headers.origin && req.headers.origin !== 'http://' + host)
        )
          throw new Fault(403, '仅限本机验收');
        if (req.url === '/' && req.method === 'GET') {
          const page = readFileSync(resolve(root, 'apps/web/.dist/floor.html'));
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(
            page
              .toString()
              .replace(
                '<head>',
                '<head><meta name="uat-operator" content="' + operator + '">'
              )
          );
          return;
        }
        if (req.headers['x-bluecat-uat'] !== 'floor-v1')
          throw new Fault(403, '缺少验收标记');
        const local = req.headers['x-uat-operator'] === operator;
        const post = req.method === 'POST';
        const data = post
          ? await body(req, req.url === api + '/evidence' ? 7000000 : 8192)
          : null;
        if (local && !req.headers['x-uat-session']) {
          if (
            full &&
            roots.FLOOR === rootId &&
            req.url === api + '/regional' &&
            (post || req.method === 'GET')
          ) {
            if (
              post &&
              data?.enable === true &&
              Object.keys(data).length === 1
            ) {
              await registry(db, roots, true);
              await enable();
              res.end(JSON.stringify({ enabled: true }));
              return;
            }
            res.end(
              JSON.stringify(
                await regional(
                  db,
                  roots,
                  comparison?.roots,
                  post ? data : undefined
                )
              )
            );
            return;
          }
          if (
            (post || req.method === 'GET') &&
            req.url.startsWith(api + '/office/')
          ) {
            const scope = req.url.slice((api + '/office/').length);
            if (post && !data) throw new Fault(400, '缺少操作内容');
            res.end(
              JSON.stringify(
                await office(db, roots, scope, post ? data : undefined)
              )
            );
            return;
          }
          if (
            req.method === 'GET' &&
            [api + '/register', api + '/ledger'].includes(req.url)
          ) {
            res.end(
              JSON.stringify(
                await registry(db, roots, req.url === api + '/ledger')
              )
            );
            return;
          }
          if (post && req.url === api + '/register') {
            res.end(
              JSON.stringify(await recordWork(db, roots, null, 'manager', data))
            );
            return;
          }
          if (
            [api + '/recovery', api + '/audit'].includes(req.url) &&
            (post || req.method === 'GET')
          ) {
            const scope = req.url.endsWith('/audit') ? 'audit' : 'manager';
            const result = post
              ? data?.ack
                ? await ackAlert(db, roots, null, scope, data.ack)
                : await recordWork(db, roots, null, scope, data)
              : await controlBoard(db, roots, scope);
            res.end(JSON.stringify(result));
            return;
          }
          if (post && req.url === api + '/evidence') {
            res.end(
              JSON.stringify(
                await uploadEvidence(db, roots, null, 'manager', data)
              )
            );
            return;
          }
          const auditPhoto = req.url.startsWith(api + '/audit/evidence/');
          const photoPrefix =
            api + (auditPhoto ? '/audit/evidence/' : '/evidence/');
          if (req.method === 'GET' && req.url.startsWith(photoPrefix)) {
            res.end(
              JSON.stringify(
                await previewPhoto(
                  db,
                  roots,
                  req.url.slice(photoPrefix.length),
                  auditPhoto
                )
              )
            );
            return;
          }
          if (post && req.url === api + '/alerts/ack') {
            res.end(
              JSON.stringify(await ackAlert(db, roots, null, 'manager', data))
            );
            return;
          }
        }
        if (post && req.url === api + '/session') {
          let grant;
          if (local) grant = await assignment(data);
          else {
            if (Date.now() > resetAt) {
              misses = 0;
              resetAt = Date.now() + 60000;
            }
            if (misses >= 12) throw new Fault(429, '尝试次数过多，请稍后重试');
            const code = data?.code;
            grant = codes.get(code);
            if (!grant || grant.until < Date.now()) {
              misses++;
              throw new Fault(403, '请在后台重新生成配对码');
            }
            codes.delete(code);
            await verifyDuty(db, grant.actor);
          }
          const { actor, roundId, shift } = grant;
          for (const [key, s] of sessions)
            if (s.until <= Date.now()) sessions.delete(key);
          if (sessions.size >= 500) throw new Fault(429, '验收会话过多');
          const token = randomUUID();
          sessions.set(token, { actor, roundId, until: Date.now() + 3600000 });
          res.end(
            JSON.stringify({
              token,
              id: roundId,
              shift,
              post: actor.post,
              role: actor.role,
              personId: actor.personId
            })
          );
          return;
        }
        if (
          local &&
          req.url === api + '/inspections' &&
          (post || req.method === 'GET')
        ) {
          res.end(
            JSON.stringify(
              post
                ? await recordWork(db, roots, null, 'manager', data)
                : await inspectionBoard(db, roots)
            )
          );
          return;
        }
        if (local && req.method === 'GET' && req.url === api + '/manager') {
          res.end(JSON.stringify(await oversight(db, roots)));
          return;
        }
        if (local && post && req.url === api + '/pair') {
          const grant = await assignment(data);
          if (grant.actor.role === 'SUPERVISOR')
            throw new Fault(403, '管理签字只在后台办理');
          for (const [key, value] of codes)
            if (
              value.until < Date.now() ||
              (value.actor.personId === grant.actor.personId &&
                value.actor.post === grant.actor.post)
            )
              codes.delete(key);
          const code = randomBytes(6).toString('hex');
          codes.set(code, { ...grant, until: Date.now() + 300000 });
          res.end(JSON.stringify({ code }));
          return;
        }
        if (local && post && req.url === api + '/duties') {
          if (
            !data ||
            typeof data.post !== 'string' ||
            !Object.hasOwn(roots, data.post)
          )
            throw new Fault(400, '请选择岗位');
          if (data.change) {
            const allowed = await listDuties(db, data.post, roots[data.post]);
            if (!allowed.some((d) => d.personId === data.change.personId))
              throw new Fault(403, '该员工不在本轮范围内');
            await changeDuty(db, data.post, data.change);
            if (full) await syncAlerts(db, roots);
          }
          res.end(
            JSON.stringify(await listDuties(db, data.post, roots[data.post]))
          );
          return;
        }
        const session = sessions.get(req.headers['x-uat-session']);
        if (!session || session.until <= Date.now())
          throw new Fault(401, '演练会话已失效，请重新读取');
        const actor = session.actor;
        const id = session.roundId;
        if (post && req.url === api + '/evidence') {
          res.end(
            JSON.stringify(await uploadEvidence(db, roots, actor, id, data))
          );
          return;
        }
        if (post && req.url === api + '/alerts/ack') {
          res.end(JSON.stringify(await ackAlert(db, roots, actor, id, data)));
          return;
        }
        if (req.method === 'GET' && req.url === api) {
          const view = await readRound(db, id, actor);
          if (actor.post === 'FLOOR' && !view.sheet.following)
            view.portions = await portionSummary(db, roots.BAR);
          if (full && !view.sheet.following && actor.role !== 'SUPERVISOR') {
            const work = await employeeWork(db, roots, actor, id);
            view.queue = work.queue;
            view.alerts = work.alerts;
            view.receipts = view.receipts
              .concat(work.receipts)
              .sort((a, b) => +b.acceptedAt - +a.acceptedAt);
            view.actions.push(...view.queue.flatMap((r) => r.actions));
          }
          res.end(JSON.stringify(view));
          return;
        }
        const path = api + '/' + id + '/receipts/';
        let result;
        if (post && req.url === api + '/' + id + '/commands') {
          result = String(data?.operationId).startsWith('w-')
            ? await recordWork(db, roots, actor, id, data)
            : await submit(
                db,
                id,
                actor,
                data?.operationId,
                data?.operation,
                roots.FLOOR
              );
          if (
            full &&
            actor.post === 'CASHIER' &&
            !String(data?.operationId).startsWith('w-')
          )
            await syncAlerts(db, roots);
        } else if (req.method === 'GET' && req.url.startsWith(path)) {
          const operationId = req.url.slice(path.length);
          result = operationId.startsWith('w-')
            ? await fieldLookup(db, roots, actor, id, operationId)
            : await lookup(db, id, actor, operationId);
        } else throw new Fault(404, '未找到该验收轮次或接口');
        const { operationId, version, acceptedAt, personId } = result;
        res.end(JSON.stringify({ operationId, version, acceptedAt, personId }));
      } catch (e) {
        res.statusCode = e instanceof Fault ? e.status : 500;
        res.end(
          JSON.stringify({
            message:
              e instanceof Fault ? e.message : '未能确定结果，请查询原回执'
          })
        );
      }
    };
    return { roots, handle };
  }
  const main = await desk(rootId, operator);
  const roots = main.roots;
  if (
    full &&
    (await db.round.findUnique({
      where: { id: comparisonId },
      select: { id: true }
    }))
  )
    await enable();
  server.on('request', (req, res) => {
    if (comparison && req.url.startsWith('/comparison/')) {
      req.url = req.url.slice('/comparison'.length);
      return inComparison(() => comparison.handle(req, res));
    }
    return main.handle(req, res);
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(port, '127.0.0.1', resolve)
  );
  if (full) {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        await syncAlerts(db, roots);
        if (comparison)
          await inComparison(() => syncAlerts(db, comparison.roots));
      } catch (e) {
        console.warn('站内提醒扫描未完成', e.status ?? 500);
      } finally {
        busy = false;
      }
    };
    await tick();
    const timer = setInterval(tick, 15000);
    timer.unref();
    server.once('close', () => clearInterval(timer));
  }
  return server;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const id = process.argv[2] ?? 'floor-700';
  if (!/^floor-[0-9]{3,8}$/.test(id))
    throw new Error('请使用 floor-001 格式的演练轮次');
  const db = connect();
  const server = await serve(db, id, 4179);
  console.log('蓝猫演练店 · ' + id + ' · http://127.0.0.1:4179/');
  const stop = () => server.close(() => db.$disconnect());
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
