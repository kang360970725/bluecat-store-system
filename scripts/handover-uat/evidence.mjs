import { createRequire } from 'node:module';
import { randomUUID, createHash } from 'node:crypto';
import { Fault } from './duties.mjs';
const sharp = createRequire(
  new URL('../../apps/server/package.json', import.meta.url)
)('sharp');
const invalid = (message) => {
  throw new Fault(400, message);
};
const shared = ['P03', 'P04', 'P05'];
export function photoFields(context, row, action) {
  const camera = context.latest.FLOOR.fieldVersion >= 2;
  if (!camera) return;
  const f = action.fields.find((f) => f.key === 'photo');
  if (!f) return;
  f.camera = true;
  f.title = row.code === 'P11' ? '当轮宣传截图' : '现场照片';
  f.screenshot = row.code === 'P11';
  if (action.type !== 'I_OK' || !shared.includes(row.code)) return;
  f.wide = true;
  f.reuse = context.events
    .filter(
      (e) =>
        e.operation.type === 'I_OK' &&
        e.snapshot.wide &&
        e.snapshot.day === row.day &&
        e.item.split('-')[1] === row.period &&
        e.personId === context.actor.personId &&
        context.now - Number(e.acceptedAt) <= 900000 &&
        !e.snapshot.reusedFrom &&
        e.item !== row.id
    )
    .map((e) => ({ id: e.operation.photo, source: e.item.split('-')[2] }));
}
export async function normalizePhoto(raw) {
  if (
    typeof raw !== 'string' ||
    raw.length > 6990512 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)
  )
    invalid('照片须为有效图片，最大 5 MB');
  const input = Buffer.from(raw, 'base64');
  if (input.length > 5242880) invalid('照片超过 5 MB');
  try {
    const src = sharp(input, { limitInputPixels: 25000000, failOn: 'error' });
    const meta = await src.metadata();
    if (
      !['jpeg', 'png', 'webp'].includes(meta.format) ||
      meta.pages > 1 ||
      Math.min(meta.width, meta.height) < 48
    )
      invalid('请提交清晰的单张照片');
    for (const size of [1440, 1024, 768]) {
      const image = await src
        .clone()
        .rotate()
        .resize(size, size, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();
      if (image.length <= 768 * 1024) return image;
    }
  } catch {
    invalid('照片无法读取，请重拍或检查图片格式');
  }
  invalid('照片压缩后超过 768 KB，请重拍');
}
export async function storePhoto(tx, c, row, action, data, image) {
  const f = action?.fields.find((f) => f.camera);
  if (!f || data.version !== action.version)
    throw new Fault(409, '请刷新检查项后重新拍摄');
  const id = randomUUID();
  await tx.evidence.create({
    data: {
      id,
      rootId: c.rootId,
      item: row.id,
      stage: action.type,
      revision: action.version,
      actor: c.actor.personId,
      capturedAt: new Date(c.now),
      coverage: f.wide && data.wide === true ? 'P03-P05' : row.code,
      digest: createHash('sha256').update(image).digest('hex'),
      image: c.latest.FLOOR.fieldVersion >= 6 ? Buffer.alloc(0) : image
    }
  });
  if (c.latest.FLOOR.fieldVersion >= 6)
    await tx.evidencePayload.create({ data: { id, rootId: c.rootId, image } });
  return { id };
}
export async function bindPhoto(tx, c, row, op, next) {
  const f = row.actions
    .find((a) => a.type === op.type)
    ?.fields.find((f) => f.camera);
  if (!f) return;
  if (!/^[a-f0-9-]{36}$/.test(op.photo))
    invalid('请拍摄现场照片，不能只填编号');
  const source = await tx.evidence.findUnique({
    where: { id: op.photo },
    select: {
      rootId: true,
      item: true,
      stage: true,
      revision: true,
      actor: true,
      capturedAt: true,
      coverage: true,
      digest: true
    }
  });
  if (
    !source ||
    source.rootId !== c.rootId ||
    source.actor !== c.actor.personId
  )
    invalid('照片与本店、本人不匹配');
  if (
    c.events.some(
      (e) => e.item === 'KEEP-' + op.photo && e.snapshot.disposition
    )
  )
    invalid('已封存证据不能重新绑定');
  const past = c.events.filter((e) => e.snapshot.imageDigest === source.digest);
  if (source.item !== row.id) {
    const reuse = f.reuse?.find((e) => e.id === op.photo);
    if (
      !reuse ||
      source.coverage !== 'P03-P05' ||
      source.stage !== 'I_OK' ||
      c.now - Number(source.capturedAt) > 900000
    )
      invalid('仅可引用同店同轮、覆盖当前范围的有效照片');
    next.reusedFrom = source.item;
  } else {
    if (
      source.revision !== op.version ||
      source.stage !== op.type ||
      c.now - Number(source.capturedAt) > 1800000
    )
      invalid('凭据已过期或检查状态变化，请重拍');
    if (past.length) invalid('图片已用于其他记录，请按规则引用或重新拍摄');
    next.wide = source.coverage === 'P03-P05';
  }
  next.imageDigest = source.digest;
  next.imageId = op.photo;
}
