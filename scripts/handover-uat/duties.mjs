import { AsyncLocalStorage } from 'node:async_hooks';
const storeContext = new AsyncLocalStorage();
export const currentStore = () => storeContext.getStore() ?? storeId;
export const inComparison = (fn) => storeContext.run('fictional-compare', fn);
export class Fault extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const storeId = 'fictional-store';
const shifts = ['白班', '夜班', '早班'];
export function roster(post, shiftNo = 0) {
  const label = { FLOOR: '外场', CASHIER: '收银', BAR: '吧员' }[post];
  if (!label) throw new Fault(403, '无效岗位');
  return {
    OUT: shifts[shiftNo % 3] + label,
    IN: shifts[(shiftNo + 1) % 3] + label,
    SUPERVISOR: '值班经理'
  };
}
export function actorFor(role, post = 'FLOOR', shiftNo = 0) {
  if (typeof role !== 'string' || !['OUT', 'IN', 'SUPERVISOR'].includes(role))
    throw new Fault(403, '请选择有效岗位身份');
  return {
    storeId: currentStore(),
    post,
    role,
    personId: roster(post, shiftNo)[role]
  };
}
export const auditor = () => ({
  storeId: currentStore(),
  post: 'AUDIT',
  role: 'AUDITOR',
  personId: '区域督导'
});
export const officeActor = (scope) =>
  scope === 'finance'
    ? {
        storeId: currentStore(),
        personId: '验收财务',
        post: 'FINANCE',
        role: 'FINANCE'
      }
    : scope === 'admin'
      ? {
          storeId: currentStore(),
          personId: '本机验收管理员',
          post: 'ADMIN',
          role: 'ADMIN'
        }
      : scope === 'audit'
        ? auditor()
        : actorFor('SUPERVISOR');
const reserve = (post) =>
  '支援' + { FLOOR: '外场', CASHIER: '收银', BAR: '吧员' }[post];
export async function seedDuties(db, post) {
  const storeId = currentStore();
  const employees = new Set([
    reserve(post),
    ...Object.values(roster(post)),
    roster(post, 1).IN
  ]);
  await db.duty.createMany({
    data: [
      ...['finance', 'admin'].map((scope) => {
        const { post, personId } = officeActor(scope);
        return { storeId, post, personId, canHold: false, canSign: true };
      }),
      {
        storeId,
        post: 'AUDIT',
        personId: '区域督导',
        canHold: false,
        canSign: true
      },
      ...[...employees].map((personId) => ({
        storeId,
        post,
        personId,
        canHold: personId !== '值班经理',
        canSign: personId === '值班经理'
      }))
    ],
    skipDuplicates: true
  });
}
const key = ({ storeId, post, personId }) => ({
  storeId_post_personId: { storeId, post, personId }
});
export async function verifyDuty(db, actor, write = false) {
  const { storeId: store, post, personId, role } = actor;
  if (write)
    await db.$queryRaw`SELECT revision FROM uat_duty WHERE storeId=${store} AND post=${post} AND personId=${personId} FOR UPDATE`;
  const grant = await db.duty.findUnique({ where: key(actor) });
  const now = new Date();
  if (
    !grant ||
    ((['FINANCE', 'ADMIN'].includes(role) ||
      ['FINANCE', 'ADMIN'].includes(post)) &&
      (role !== post ||
        personId !== officeActor(role.toLowerCase()).personId ||
        !grant.canSign)) ||
    (role === 'AUDITOR' &&
      (post !== 'AUDIT' || personId !== '区域督导' || !grant.canSign)) ||
    (post === 'AUDIT' && role !== 'AUDITOR') ||
    store !== currentStore() ||
    !grant.enabled ||
    !grant.onDuty ||
    grant.validFrom > now ||
    (grant.validUntil && grant.validUntil <= now) ||
    (actor.revision != null && grant.revision !== actor.revision) ||
    (role === 'SUPERVISOR' &&
      (!grant.canSign || grant.personId !== '值班经理')) ||
    (role !== 'SUPERVISOR' && grant.personId === '值班经理')
  )
    throw new Fault(403, '本岗授权已变化或不在有效值守时段，请重新核实');
  return { ...grant, role };
}
export async function listDuties(db, post, rootId) {
  const storeId = currentStore();
  const names = new Set([...Object.values(roster(post)), roster(post, 1).IN]);
  let id = rootId;
  for (let i = 0; id && i <= 1000; i++) {
    const round = await db.round.findUniqueOrThrow({
      where: { id },
      include: { following: { select: { id: true } } }
    });
    if (round.storeId !== storeId || round.post !== post)
      throw new Fault(403, '岗位范围不一致');
    names.add(round.outgoing);
    names.add(round.incoming);
    id = round.following?.id;
  }
  return db.duty.findMany({
    where: { storeId, post, personId: { in: [...names] } },
    orderBy: { personId: 'asc' }
  });
}
export async function changeDuty(db, post, input) {
  const storeId = currentStore();
  const { personId, field, value, reason, revision } = input ?? {};
  if (
    typeof personId !== 'string' ||
    !Number.isInteger(revision) ||
    typeof reason !== 'string' ||
    !reason.trim() ||
    reason.length > 200 ||
    ![
      'canHold',
      'enabled',
      'onDuty',
      'canSign',
      'canCollect',
      'canApprove'
    ].includes(field) ||
    (['canCollect', 'canApprove'].includes(field) &&
      (post !== 'CASHIER' || personId !== '值班经理')) ||
    typeof value !== 'boolean' ||
    (field === 'canSign' && personId !== '值班经理') ||
    (field === 'canHold' && personId === '值班经理')
  )
    throw new Fault(400, '请核实变更项并填写原因');
  return db.$transaction(async (tx) => {
    const where = key({ storeId, post, personId });
    const previous = await tx.duty.findUnique({ where });
    if (
      !previous ||
      previous.revision !== revision ||
      previous[field] === value
    )
      throw new Fault(409, '授权已变化，请刷新核对');
    const updated = await tx.duty.updateMany({
      where: { storeId, post, personId, revision },
      data: { [field]: value, revision: { increment: 1 } }
    });
    if (!updated.count) throw new Fault(409, '授权已变化，请刷新核对');
    const current = await tx.duty.findUniqueOrThrow({ where });
    await tx.dutyChange.create({
      data: {
        storeId,
        post,
        personId,
        revision: current.revision,
        reason: reason.trim(),
        operator: '本机验收管理员',
        previous: { [field]: previous[field] },
        current: { [field]: value }
      }
    });
    return current;
  });
}
