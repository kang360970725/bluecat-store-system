import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  UnauthorizedException
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { CurrentUser } from '@bluecat/shared';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { assessDeviceHealth, type DeviceHealthPoint } from './device-health';
import { parseDeviceIngest } from './device-ingest';

const RETENTION_MS = 3 * 24 * 60 * 60 * 1000;
const operating = { deletedAt: null, status: 'OPERATING' } as const;

function hash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function authorize(user: CurrentUser) {
  if (!user.roles.includes('super_admin'))
    throw new ForbiddenException('只有超级管理员可管理试点设备');
}

@Injectable()
export class V2DeviceMonitorService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private cleaning = false;
  private readonly logger = new Logger(V2DeviceMonitorService.name);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.clean(), 60 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async clean() {
    if (this.cleaning) return;
    this.cleaning = true;
    try {
      const cutoff = new Date(Date.now() - RETENTION_MS);
      await this.prisma
        .$executeRaw`DELETE FROM v2_device_telemetry WHERE at < ${cutoff} ORDER BY at LIMIT 100000`;
    } catch (error) {
      this.logger.warn(
        error instanceof Error ? error.message : '设备遥测清理失败'
      );
    } finally {
      this.cleaning = false;
    }
  }

  stores(user: CurrentUser) {
    authorize(user);
    return this.prisma.v2Store
      .findMany({
        where: operating,
        orderBy: { code: 'asc' },
        select: {
          id: true,
          name: true,
          code: true,
          deviceTerminals: {
            orderBy: { seat: 'asc' },
            select: {
              id: true,
              seat: true,
              lastSeenAt: true,
              version: true,
              deviceId: true,
              activeDiagnosticId: true,
              credentialHash: true
            }
          }
        }
      })
      .then((stores) =>
        stores.map((store) => ({
          ...store,
          deviceTerminals: store.deviceTerminals.map(
            ({ credentialHash, ...terminal }) => ({
              ...terminal,
              enabled: credentialHash !== null
            })
          )
        }))
      );
  }

  async pair(user: CurrentUser, storeId: string, raw: unknown) {
    authorize(user);
    const seat =
      typeof raw === 'object' &&
      raw !== null &&
      'seat' in raw &&
      typeof raw.seat === 'string'
        ? raw.seat.trim()
        : '';
    if (!seat || seat.length > 64 || /[\u0000-\u001f]/.test(seat))
      throw new BadRequestException('请输入有效机位号');
    const store = await this.prisma.v2Store.findFirst({
      where: { id: storeId, ...operating },
      select: { id: true }
    });
    if (!store) throw new NotFoundException('营业门店不存在');
    const secret = randomBytes(32).toString('hex');
    const credentialHash = hash(secret);
    const current = await this.prisma.v2DeviceTerminal.findUnique({
      where: { storeId_seat: { storeId, seat } }
    });
    if (current?.credentialHash)
      throw new ConflictException('机位已有有效凭证。重新配对前请先吊销。');
    if (!current) {
      try {
        const result = await this.prisma.v2DeviceTerminal.create({
          data: { storeId, seat, credentialHash },
          select: { id: true }
        });
        return { id: result.id, secret };
      } catch (error) {
        if (
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          error.code !== 'P2002'
        )
          throw error;
        throw new ConflictException('机位已配对，请刷新页面。');
      }
    }
    const result = await this.prisma.v2DeviceTerminal.updateMany({
      where: { id: current.id, credentialHash: null },
      data: { credentialHash, deviceId: null, lastSeenAt: null, version: null }
    });
    if (result.count !== 1)
      throw new ConflictException('机位已配对，请刷新页面。');
    return { id: current.id, secret };
  }

  private async getTerminal(db: Prisma.TransactionClient, id: string) {
    const terminal = await db.v2DeviceTerminal.findFirst({
      where: { id, store: operating }
    });
    if (!terminal) throw new NotFoundException('营业门店机位不存在');
    return terminal;
  }

  async points(user: CurrentUser, id: string, capture?: string) {
    authorize(user);
    const terminal = await this.getTerminal(this.prisma, id);
    const where = {
      terminalId: id,
      at: { gte: new Date(Date.now() - RETENTION_MS) }
    };
    const [points, captures, active] = await Promise.all([
      this.prisma.v2DeviceTelemetry.findMany({
        where: {
          ...where,
          ...(capture ? { captureId: capture } : { kind: 'normal' })
        },
        orderBy: { at: 'desc' },
        take: 600,
        select: {
          at: true,
          kind: true,
          captureId: true,
          trigger: true,
          payload: true
        }
      }),
      this.prisma.v2DeviceTelemetry.groupBy({
        where: { ...where, kind: { not: 'normal' } },
        by: ['captureId', 'kind', 'trigger'],
        _max: { at: true },
        orderBy: { _max: { at: 'desc' } },
        take: 20
      }),
      this.active(this.prisma, terminal.activeDiagnosticId, new Date())
    ]);
    const assessment = assessDeviceHealth(
      points.map((point) => ({
        at: point.at,
        kind: point.kind as DeviceHealthPoint['kind'],
        trigger: point.trigger ?? undefined,
        payload: point.payload as DeviceHealthPoint['payload']
      })),
      {
        now: new Date(),
        scope: capture ? 'capture' : 'recent',
        deviceId: terminal.deviceId,
        lastSeenAt: terminal.lastSeenAt,
        enabled: terminal.credentialHash !== null
      }
    );
    return { points: points.reverse(), captures, active, assessment };
  }

  private active(db: Prisma.TransactionClient, id: string | null, now: Date) {
    if (!id) return null;
    return db.v2DeviceDiagnostic.findFirst({
      where: { id, expiresAt: { gt: now }, stoppedAt: null },
      select: { id: true, expiresAt: true }
    });
  }

  diagnostic(user: CurrentUser, id: string) {
    authorize(user);
    return this.prisma.$transaction(async (tx) => {
      const terminal = await this.getTerminal(tx, id);
      if (
        !terminal.credentialHash ||
        !terminal.lastSeenAt ||
        Date.now() - +terminal.lastSeenAt > 45_000
      ) {
        throw new ConflictException('终端离线，暂时无法开始诊断');
      }
      if (await this.active(tx, terminal.activeDiagnosticId, new Date())) {
        throw new ConflictException('诊断已开启');
      }
      const session = await tx.v2DeviceDiagnostic.create({
        data: {
          terminalId: id,
          startedBy: user.id,
          expiresAt: new Date(Date.now() + 5 * 60_000)
        }
      });
      const result = await tx.v2DeviceTerminal.updateMany({
        where: {
          id,
          activeDiagnosticId: terminal.activeDiagnosticId,
          credentialHash: terminal.credentialHash,
          store: operating
        },
        data: { activeDiagnosticId: session.id }
      });
      if (result.count !== 1)
        throw new ConflictException('终端状态已变化，请刷新页面');
      return { id: session.id, expiresAt: session.expiresAt };
    });
  }

  stop(user: CurrentUser, id: string, revoke: boolean) {
    authorize(user);
    return this.prisma.$transaction(async (tx) => {
      const terminal = await this.getTerminal(tx, id);
      const result = await tx.v2DeviceTerminal.updateMany({
        where: {
          id,
          activeDiagnosticId: terminal.activeDiagnosticId,
          credentialHash: terminal.credentialHash
        },
        data: {
          activeDiagnosticId: null,
          ...(revoke ? { credentialHash: null } : {})
        }
      });
      if (result.count !== 1)
        throw new ConflictException('终端状态已变化，请刷新页面');
      if (terminal.activeDiagnosticId) {
        await tx.v2DeviceDiagnostic.updateMany({
          where: {
            id: terminal.activeDiagnosticId,
            stoppedAt: null,
            expiresAt: { gt: new Date() }
          },
          data: { stoppedAt: new Date(), stoppedBy: user.id }
        });
      }
      return { ok: true };
    });
  }

  async ingest(authorization: string | undefined, raw: unknown) {
    const token = /^Bearer ([a-f0-9]{64})$/.exec(authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException('终端凭证无效');
    const credentialHash = hash(token);
    const now = new Date();
    const registered = await this.prisma.v2DeviceTerminal.findFirst({
      where: { credentialHash, store: operating },
      select: { id: true, deviceId: true }
    });
    if (!registered) throw new UnauthorizedException('终端凭证无效');
    const { device, version, points } = parseDeviceIngest(raw, now);
    if (registered.deviceId && registered.deviceId !== device)
      throw new ConflictException('终端身份已变化，请重新配对');

    return this.prisma.$transaction(async (tx) => {
      const result = await tx.v2DeviceTerminal.updateMany({
        where: {
          id: registered.id,
          credentialHash,
          deviceId: registered.deviceId,
          store: operating,
          OR: [
            { lastSeenAt: null },
            { lastSeenAt: { lte: new Date(+now - 1500) } }
          ]
        },
        data: { deviceId: device, version, lastSeenAt: now }
      });
      if (!result.count)
        throw new HttpException('终端状态变化或上报过快，请稍后重试', 429);
      const requestedIds = [
        ...new Set(
          points
            .filter(({ kind }) => kind === 'diagnostic')
            .map(({ captureId }) => captureId)
        )
      ];
      const sessions = requestedIds.length
        ? await tx.v2DeviceDiagnostic.findMany({
            where: { terminalId: registered.id, id: { in: requestedIds } },
            select: {
              id: true,
              startedAt: true,
              stoppedAt: true,
              expiresAt: true
            }
          })
        : [];
      const sessionsById = new Map(
        sessions.map((session) => [session.id, session])
      );
      const fresh = points.filter((point) => {
        if (+point.at < +now - RETENTION_MS) return false;
        if (point.kind !== 'diagnostic') return true;
        const session = sessionsById.get(point.captureId);
        return (
          !!session &&
          +point.at >= +session.startedAt &&
          +point.at <= +(session.stoppedAt ?? session.expiresAt)
        );
      });
      if (fresh.length) {
        await tx.v2DeviceTelemetry.createMany({
          data: fresh.map((point) => ({ ...point, terminalId: registered.id })),
          skipDuplicates: true
        });
      }
      const terminal = await tx.v2DeviceTerminal.findUniqueOrThrow({
        where: { id: registered.id }
      });
      return {
        serverAt: now,
        diagnostic: await this.active(tx, terminal.activeDiagnosticId, now)
      };
    });
  }
}
