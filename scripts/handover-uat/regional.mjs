import { Fault, auditor, verifyDuty, inComparison } from './duties.mjs';
import { registry, office } from './fieldwork.mjs';

const project = ({ at, by, label, due }) => ({ at, by, label, due });
async function readStore(db, roots, store, name) {
  const { entries, now, governed, access, grantVersion } = await registry(
    db,
    roots,
    true,
    true
  );
  return {
    store,
    name,
    now,
    governed,
    access,
    grantVersion,
    entries: entries.map(
      ({
        trackId,
        title,
        kind,
        owner,
        open,
        status,
        version,
        tracking,
        escalated,
        due,
        trail,
        follow
      }) => ({
        key: store + '/' + trackId,
        title,
        kind,
        owner,
        open,
        status,
        version,
        tracking,
        escalated,
        due,
        trail: trail.map(project),
        follow: follow.map(project)
      })
    )
  };
}
// Only the two server-selected fictional desks can participate. No caller-supplied roots.
export async function regional(db, roots, other, body) {
  await verifyDuty(db, auditor());
  if (body !== undefined) {
    const { key, operation, operationId } = body ?? {};
    const [store, lineId, ...rest] =
      typeof key === 'string' ? key.split('/') : [];
    if (
      rest.length ||
      !lineId?.startsWith('X-') ||
      !['FOLLOW', 'RESOLVE', 'ESCALATE'].includes(operation?.type) ||
      Object.keys(operation).some(
        (k) => !['type', 'version', 'minutes', 'proof'].includes(k)
      )
    )
      throw new Fault(400, '仅可追踪原店事项');
    const apply = (target) =>
      office(db, target, 'audit', {
        operationId,
        grantVersion: body.grantVersion,
        operation: { ...operation, lineId }
      });
    if (store === 'main') return apply(roots);
    if (store === 'comparison' && other)
      return inComparison(() => apply(other));
    throw new Fault(403, '门店不在授权范围');
  }
  const stores = [];
  try {
    stores.push(await readStore(db, roots, 'main', '蓝猫演练店'));
  } catch (e) {
    if (!(e instanceof Fault && e.status === 403)) throw e;
  }
  if (other) {
    try {
      stores.push(
        await inComparison(() =>
          readStore(db, other, 'comparison', '虚构对照店')
        )
      );
    } catch (e) {
      if (!(e instanceof Fault && e.status === 403)) throw e;
    }
  }
  return { stores, enabled: !!other };
}
