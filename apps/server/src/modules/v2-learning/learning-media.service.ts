import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import sharp from 'sharp';
import { PrismaService } from '../../database/prisma.service';
import { TaskEvidenceObjectStorage } from '../v2-operational-tasks/task-evidence-storage';

export const mediaFields = {
  id: true,
  kind: true,
  caption: true,
  afterParagraph: true
};
export const mediaList = {
  select: mediaFields,
  orderBy: { sortOrder: 'asc' as const }
};
export const expiresTomorrow = () => new Date(Date.now() + 86400000);
export type LearningUpload = { mimetype: string; buffer: Buffer };

// Walk bounded ISO BMFF boxes. A codec name in metadata is not a video track.
function isAvcMp4(bytes: Buffer) {
  function boxes(data: Buffer, path: string[]): boolean {
    let offset = 0;
    while (offset + 8 <= data.length) {
      const size = data.readUInt32BE(offset);
      if (size < 8 || size > data.length - offset) return false;
      const name = data.toString('latin1', offset + 4, offset + 8);
      if (name === path[0]) {
        if (path.length === 1) return size > 8;
        const payload = data.subarray(
          offset + 8 + (name === 'stsd' ? 8 : 0),
          offset + size
        );
        if (boxes(payload, path.slice(1))) return true;
      }
      offset += size;
    }
    return false;
  }
  return (
    bytes.toString('latin1', 4, 8) === 'ftyp' &&
    boxes(bytes, ['mdat']) &&
    boxes(bytes, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd', 'avc1'])
  );
}

export async function prepareMedia(file?: LearningUpload) {
  if (!file?.buffer.length) throw new BadRequestException('请选择文件');
  const bytes = file.buffer;
  if (file.mimetype === 'video/mp4') {
    if (!isAvcMp4(bytes))
      throw new BadRequestException('请上传 H.264 编码的 MP4 视频');
    return { kind: 'video', bytes } as const;
  }
  if (bytes.length > 5 * 1024 * 1024)
    throw new BadRequestException('图片不能超过 5 MB');
  try {
    const image = sharp(bytes, { limitInputPixels: 40000000 });
    const meta = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format) || (meta.pages ?? 1) > 1)
      throw Error();
    return {
      kind: 'image',
      bytes: await image
        .rotate()
        .resize({ width: 1800, withoutEnlargement: true })
        .flatten({ background: '#fff' })
        .jpeg({ quality: 86 })
        .toBuffer()
    } as const;
  } catch {
    throw new BadRequestException('请上传有效的 JPG、PNG 或 WebP 静态图片');
  }
}

@Injectable()
export class LearningMediaService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private logger = new Logger(LearningMediaService.name);
  constructor(
    private db: PrismaService,
    private storage: TaskEvidenceObjectStorage
  ) {}
  onModuleInit() {
    this.timer = setInterval(
      () =>
        void this.cleanup().catch(() =>
          this.logger.warn('学习附件清理失败，下轮重试')
        ),
      3600000
    );
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async cleanup() {
    const expired = await this.db.v2LearningMedia.findMany({
      where: { materialCode: null, expiresAt: { lte: new Date() } },
      orderBy: { expiresAt: 'asc' },
      take: 100
    });
    for (const row of expired) {
      try {
        await this.storage.delete(row.objectKey);
        await this.db.v2LearningMedia.deleteMany({
          where: { id: row.id, materialCode: null }
        });
      } catch {
        this.logger.warn('学习附件清理失败 ' + row.id);
      }
    }
  }
  async upload(file?: LearningUpload) {
    const { kind, bytes } = await prepareMedia(file);
    const stored = await this.storage.put(
      bytes,
      kind === 'video' ? 'learning-video' : 'learning-image'
    );
    try {
      return await this.db.v2LearningMedia.create({
        data: {
          id: randomUUID(),
          kind,
          objectKey: stored.objectKey,
          checksum: stored.checksumSha256,
          expiresAt: expiresTomorrow()
        },
        select: mediaFields
      });
    } catch (error) {
      await this.storage
        .delete(stored.objectKey)
        .catch(() =>
          this.logger.error('学习附件需人工清理 ' + stored.objectKey)
        );
      throw error;
    }
  }
  async send(id: string, res: Response, admin = false) {
    const row = await this.db.v2LearningMedia.findFirst({
      where: {
        id,
        ...(admin ? {} : { material: { status: 'PUBLISHED' as const } })
      }
    });
    if (!row) throw new NotFoundException('附件不存在或资料未发布');
    const data = await this.storage.get(row.objectKey, row.checksum);
    res
      .set({
        'Content-Type': row.kind === 'video' ? 'video/mp4' : 'image/jpeg',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff'
      })
      .send(data);
  }
}
