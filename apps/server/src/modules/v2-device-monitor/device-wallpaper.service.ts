import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CurrentUser } from '@bluecat/shared';
import sharp from 'sharp';
import { PrismaService } from '../../database/prisma.service';
import { TaskEvidenceObjectStorage } from '../v2-operational-tasks/task-evidence-storage';
import {
  deviceCredentialHash,
  deviceOperatingStore,
  requireDeviceAdmin
} from './device-access';

export const MAX_WALLPAPER_UPLOAD = 8 * 1024 * 1024;
type DeviceImageNamespace = 'device-wallpaper' | 'device-announcement';
const imageProfile = {
  'device-wallpaper': { width: 3840, height: 2160, max: 2 * 1024 * 1024 },
  'device-announcement': { width: 1080, height: 720, max: 512 * 1024 }
};
const assetInfo = {
  id: true,
  name: true,
  width: true,
  height: true,
  bytes: true,
  createdAt: true
} as const;

@Injectable()
export class DeviceWallpaperService {
  constructor(
    private readonly db: PrismaService,
    private readonly images: TaskEvidenceObjectStorage
  ) {}

  assets(user: CurrentUser) {
    requireDeviceAdmin(user);
    return this.db.v2DeviceWallpaperAsset.findMany({
      where: { objectKey: { startsWith: 'device-wallpaper/' } },
      select: assetInfo,
      orderBy: { createdAt: 'desc' },
      take: 100
    });
  }

  async upload(
    user: CurrentUser,
    rawName: unknown,
    bytes?: Buffer,
    namespace: DeviceImageNamespace = 'device-wallpaper'
  ) {
    requireDeviceAdmin(user);
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    if (
      !name ||
      name.length > 100 ||
      !bytes?.length ||
      bytes.length > MAX_WALLPAPER_UPLOAD
    )
      throw new BadRequestException(
        '请输入名称并选择不超过 8 MB 的 JPG 或 PNG'
      );
    const profile = imageProfile[namespace];
    let body: Buffer;
    let width: number;
    let height: number;
    try {
      const image = sharp(bytes, {
        limitInputPixels: 20_000_000,
        failOn: 'error'
      });
      const meta = await image.metadata();
      if (!['jpeg', 'png'].includes(meta.format ?? '') || (meta.pages ?? 1) > 1)
        throw new Error('invalid image');
      const output = await image
        .rotate()
        .resize({
          width: profile.width,
          height: profile.height,
          fit: 'inside',
          withoutEnlargement: true
        })
        .flatten({ background: '#101010' })
        .jpeg({ quality: 83, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });
      ({
        data: body,
        info: { width, height }
      } = output);
    } catch {
      throw new BadRequestException(
        '图片损坏或尺寸超限，请选择有效的 JPG 或 PNG'
      );
    }
    if (body.length > profile.max)
      throw new BadRequestException('处理后的图片过大，请缩小后重试');
    const stored = await this.images.put(body, namespace);
    try {
      return await this.db.v2DeviceWallpaperAsset.create({
        data: {
          name,
          objectKey: stored.objectKey,
          sha256: stored.checksumSha256,
          width,
          height,
          bytes: body.length,
          createdBy: user.id
        },
        select: assetInfo
      });
    } catch (error) {
      await this.images.delete(stored.objectKey).catch(() => undefined);
      throw error;
    }
  }

  async preview(
    user: CurrentUser,
    id: string,
    namespace: DeviceImageNamespace = 'device-wallpaper'
  ) {
    requireDeviceAdmin(user);
    return this.assetBytes(id, namespace);
  }

  async publish(
    user: CurrentUser,
    storeId: string,
    raw: unknown,
    restore: boolean
  ) {
    requireDeviceAdmin(user);
    if (!raw || typeof raw !== 'object')
      throw new BadRequestException('请选择发布范围');
    const body = raw as Record<string, unknown>;
    const ids = Array.isArray(body.terminalIds)
      ? [...new Set(body.terminalIds)]
      : [];
    if (
      ids.length > 1000 ||
      ids.some((id) => typeof id !== 'string' || !id || id.length > 191) ||
      (body.allStore !== true && !ids.length) ||
      (body.allStore === true && ids.length)
    ) {
      throw new BadRequestException('请选择整店或指定机位');
    }
    const wallpaper = body.wallpaperId;
    if (
      !restore &&
      (typeof wallpaper !== 'string' ||
        !(await this.db.v2DeviceWallpaperAsset.findFirst({
          where: {
            id: wallpaper,
            objectKey: { startsWith: 'device-wallpaper/' }
          },
          select: { id: true }
        })))
    ) {
      throw new NotFoundException('壁纸不存在');
    }
    const revision = randomUUID();
    const limit = ids.length
      ? Prisma.sql`AND d.id IN (${Prisma.join(ids)})`
      : Prisma.empty;
    const assign = restore
      ? Prisma.sql`d.wallpaper_id = d.previous_wallpaper_id, d.previous_wallpaper_id = NULL`
      : Prisma.sql`d.previous_wallpaper_id = IF(d.wallpaper_id <=> ${wallpaper as string}, d.previous_wallpaper_id, d.wallpaper_id), d.wallpaper_id = ${wallpaper as string}`;
    const existing = restore
      ? Prisma.sql`AND d.wallpaper_id IS NOT NULL`
      : Prisma.empty;
    const affected = await this.db.$executeRaw`
      UPDATE v2_device_terminals d
      SET ${assign}, d.wallpaper_revision = ${revision}, d.wallpaper_status = 'pending',
        d.wallpaper_updated_at = NOW(3), d.wallpaper_updated_by = ${user.id}
      WHERE d.store_id = ${storeId} AND d.credential_hash IS NOT NULL AND d.device_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM v2_stores s WHERE s.id = d.store_id AND s.deleted_at IS NULL AND s.status = 'OPERATING')
        ${limit} ${existing}
    `;
    if (!affected) throw new ConflictException('该范围没有可操作的已配对机位');
    return { revision, affected };
  }

  async deviceImage(
    auth: string | undefined,
    device: string | undefined,
    revision: string
  ) {
    const terminal = await this.resolve(auth, device, revision);
    if (!terminal.wallpaperId) throw new NotFoundException('没有分配壁纸');
    return this.assetBytes(terminal.wallpaperId);
  }

  async acknowledge(
    auth: string | undefined,
    device: string | undefined,
    revision: string,
    raw: unknown
  ) {
    const terminal = await this.resolve(auth, device, revision);
    const state =
      raw && typeof raw === 'object' && 'status' in raw
        ? raw.status
        : undefined;
    if (state !== 'applied' && state !== 'waiting' && state !== 'failed')
      throw new BadRequestException('无效的壁纸结果');
    await this.db.v2DeviceTerminal.updateMany({
      where: {
        id: terminal.id,
        credentialHash: terminal.credentialHash,
        wallpaperRevision: revision,
        deviceId: device,
        store: deviceOperatingStore,
        NOT: { wallpaperStatus: state }
      },
      data: { wallpaperStatus: state, wallpaperUpdatedAt: new Date() }
    });
    return { status: state };
  }

  private async resolve(
    auth: string | undefined,
    device: string | undefined,
    revision: string
  ) {
    const credentialHash = deviceCredentialHash(auth);
    if (!device || !/^[a-f0-9]{32}$/.test(device))
      throw new UnauthorizedException('终端身份无效');
    const terminal = await this.db.v2DeviceTerminal.findFirst({
      where: { credentialHash, deviceId: device, store: deviceOperatingStore },
      select: {
        id: true,
        credentialHash: true,
        wallpaperRevision: true,
        wallpaperId: true
      }
    });
    if (!terminal) throw new UnauthorizedException('终端凭证无效');
    if (terminal.wallpaperRevision !== revision)
      throw new ConflictException('壁纸任务已变更');
    return terminal;
  }

  async assetBytes(
    id: string,
    namespace: DeviceImageNamespace = 'device-wallpaper'
  ) {
    const asset = await this.db.v2DeviceWallpaperAsset.findFirst({
      where: { id, objectKey: { startsWith: namespace + '/' } },
      select: { objectKey: true, sha256: true }
    });
    if (!asset) throw new NotFoundException('图片不存在');
    return {
      bytes: await this.images.get(asset.objectKey, asset.sha256),
      sha256: asset.sha256
    };
  }
}
