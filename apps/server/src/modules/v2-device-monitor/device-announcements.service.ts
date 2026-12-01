import {
  BadRequestException,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import type { CurrentUser } from '@bluecat/shared';
import type { V2DeviceDesktopAnnouncement } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { deviceOperatingStore, requireDeviceAdmin } from './device-access';

export type Announcement = {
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
    const { title, body, start, end } = item as Record<string, unknown>;
    if (
      typeof title !== 'string' ||
      !title.trim() ||
      title.trim().length > 48 ||
      typeof body !== 'string' ||
      !body.trim() ||
      body.trim().length > 120 ||
      /[\u0000-\u001f]/.test(title) ||
      /[\u0000-\u0009\u000b-\u001f]/.test(body)
    )
      throw new BadRequestException('请填写标题和正文');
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
    return { title: title.trim(), body: body.trim(), start, end };
  });
}

@Injectable()
export class DeviceAnnouncementsService {
  private readonly cache = new Map<
    string,
    { expires: number; value: Promise<V2DeviceDesktopAnnouncement | null> }
  >();

  constructor(private readonly db: PrismaService) {}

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
    const data = { terminalIds, entries, updatedBy: user.id };
    const result = await this.db.v2DeviceDesktopAnnouncement.upsert({
      where: { storeId },
      update: data,
      create: { storeId, ...data }
    });
    this.cache.delete(storeId);
    return result;
  }

  async deliver(storeId: string, terminalId: string, now: Date) {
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
      .map(({ title, body, end }) => ({
        title,
        body,
        remainingMs: Math.min(90_000, Date.parse(end) - +now)
      }));
  }
}
