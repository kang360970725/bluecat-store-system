import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
  NotFoundException
} from '@nestjs/common';
import type { CurrentUser } from '@bluecat/shared';
import type { V2DeviceDesktopAnnouncement } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { DeviceWallpaperService } from './device-wallpaper.service';
import {
  deviceOperatingStore,
  requireDeviceAdmin,
  deviceCredentialHash
} from './device-access';

export type Announcement = {
  imageId?: string;
  title: string;
  body: string;
  start: string;
  end: string;
};

const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function readAnnouncements(input: unknown): Announcement[] {
  if (!Array.isArray(input) || input.length > 4)
    throw new BadRequestException('最多发布 4 条公告');
  return input.map((item: unknown) => {
    if (!item || typeof item !== 'object')
      throw new BadRequestException('公告格式无效');
    const { imageId, start, end } = item as Record<string, unknown>;
    const raw = item as Record<string, unknown>;
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    const body = typeof raw.body === 'string' ? raw.body.trim() : '';
    if (
      (imageId !== undefined &&
        (typeof imageId !== 'string' || !/^[a-z0-9]{1,64}$/.test(imageId))) ||
      (!imageId && (!title || !body)) ||
      title.length > 48 ||
      body.length > 120 ||
      /[\u0000-\u001f]/.test(title) ||
      /[\u0000-\u0009\u000b-\u001f]/.test(body)
    )
      throw new BadRequestException('请填写广告内容或上传有效图片');
    if (
      typeof start !== 'string' ||
      typeof end !== 'string' ||
      !DATE.test(start) ||
      !DATE.test(end) ||
      !Number.isFinite(Date.parse(start)) ||
      !Number.isFinite(Date.parse(end)) ||
      new Date(start).toISOString() !== start ||
      new Date(end).toISOString() !== end ||
      Date.parse(end) <= Date.parse(start)
    )
      throw new BadRequestException('公告结束时间必须晚于开始时间');
    return {
      title,
      body,
      start,
      end,
      ...(imageId ? { imageId: imageId as string } : {})
    };
  });
}

@Injectable()
export class DeviceAnnouncementsService {
  private readonly cache = new Map<
    string,
    { expires: number; value: Promise<V2DeviceDesktopAnnouncement | null> }
  >();

  constructor(
    private readonly db: PrismaService,
    private readonly images: DeviceWallpaperService
  ) {}

  private async requireStore(user: CurrentUser, id: string) {
    requireDeviceAdmin(user);
    if (
      !(await this.db.v2Store.findFirst({
        where: { ...deviceOperatingStore, id },
        select: { id: true }
      }))
    )
      throw new NotFoundException('营业门店不存在');
  }

  async get(user: CurrentUser, storeId: string) {
    await this.requireStore(user, storeId);
    return await this.db.v2DeviceDesktopAnnouncement.findUnique({
      where: { storeId }
    });
  }

  async save(user: CurrentUser, storeId: string, raw: unknown) {
    await this.requireStore(user, storeId);
    if (!raw || typeof raw !== 'object')
      throw new BadRequestException('公告格式无效');
    const input = raw as Record<string, unknown>;
    const entries = readAnnouncements(input.entries);
    const ids = Array.isArray(input.terminalIds)
      ? [...new Set(input.terminalIds)]
      : [];
    if (
      ids.length > 1000 ||
      ids.some((id) => typeof id !== 'string' || !id || id.length > 191) ||
      (entries.length > 0 &&
        (input.allStore === true ? ids.length > 0 : ids.length === 0))
    )
      throw new BadRequestException('请选择整店或已配对机位');
    const terminalIds = entries.length ? (ids as string[]) : [];
    if (
      terminalIds.length &&
      (await this.db.v2DeviceTerminal.count({
        where: {
          id: { in: terminalIds },
          storeId,
          deviceId: { not: null },
          credentialHash: { not: null }
        }
      })) !== terminalIds.length
    )
      throw new BadRequestException('选择的机位已变更，请刷新后重试');
    const imageIds = [
      ...new Set(entries.flatMap(({ imageId }) => (imageId ? [imageId] : [])))
    ];
    if (
      imageIds.length &&
      (await this.db.v2DeviceWallpaperAsset.count({
        where: {
          id: { in: imageIds },
          objectKey: { startsWith: 'device-announcement/' }
        }
      })) !== imageIds.length
    )
      throw new BadRequestException('有广告图片不存在，请重新上传');
    const data = { terminalIds, entries, updatedBy: user.id };
    const result = await this.db.v2DeviceDesktopAnnouncement.upsert({
      where: { storeId },
      update: data,
      create: { storeId, ...data }
    });
    this.cache.delete(storeId);
    return result;
  }

  async deviceImage(
    auth: string | undefined,
    device: string | undefined,
    imageId: string
  ) {
    const credentialHash = deviceCredentialHash(auth);
    if (!device || !/^[a-f0-9]{32}$/.test(device))
      throw new UnauthorizedException('终端身份无效');
    const terminal = await this.db.v2DeviceTerminal.findFirst({
      where: { credentialHash, deviceId: device, store: deviceOperatingStore },
      select: { id: true, storeId: true }
    });
    if (!terminal) throw new UnauthorizedException('终端凭证无效');
    const entries = await this.deliver(
      terminal.storeId,
      terminal.id,
      new Date(),
      true
    );
    if (!entries.some((entry) => entry.imageId === imageId))
      throw new NotFoundException('机位没有该广告素材');
    return this.images.assetBytes(imageId, 'device-announcement');
  }

  async deliver(
    storeId: string,
    terminalId: string,
    now: Date,
    supportsImages = false
  ) {
    let item = this.cache.get(storeId);
    if (!item || item.expires <= Date.now()) {
      const value = Promise.resolve(
        this.db.v2DeviceDesktopAnnouncement.findUnique({ where: { storeId } })
      );
      item = { expires: Date.now() + 10_000, value };
      this.cache.set(storeId, item);
      const record = item;
      void value.catch(() => {
        if (this.cache.get(storeId) === record) this.cache.delete(storeId);
      });
    }
    const content = await item.value;
    if (!content) return [];
    const terminals = content.terminalIds as string[];
    if (terminals.length && !terminals.includes(terminalId)) return [];
    return (content.entries as Announcement[])
      .filter(
        ({ start, end }) => Date.parse(start) <= +now && Date.parse(end) > +now
      )
      .filter(
        ({ title, body, imageId }) =>
          (supportsImages && imageId) || (title && body)
      )
      .map(({ title, body, end, imageId }) => ({
        ...(supportsImages && imageId ? { imageId } : {}),
        title,
        body,
        remainingMs: Math.min(90_000, Date.parse(end) - +now)
      }));
  }
}
