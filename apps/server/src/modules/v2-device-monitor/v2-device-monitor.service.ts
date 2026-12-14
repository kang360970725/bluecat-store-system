import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  UnauthorizedException
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { CurrentUser } from '@bluecat/shared';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { assessDeviceHealth, type DeviceHealthPoint } from './device-health';
import {
  frameReport,
  readFrameWindows,
  type DeviceFrameWindow
} from './device-frame-report';
import { DeviceAnnouncementsService } from './device-announcements.service';
import { parseDeviceIngest } from './device-ingest';

import { DAY, historyRange } from './device-retention-policy';
import {
  DeviceTelemetryStore,
  type DeviceSample
} from './device-telemetry-store';

import {
  deviceOperatingStore as operating,
  requireDeviceAdmin as authorize,
  deviceCredentialHash,
  hashDeviceCredential as hash,
  DEVICE_OFFLINE_MS
} from './device-access';

@Injectable()
export class V2DeviceMonitorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telemetry: DeviceTelemetryStore,
    private readonly announcements: DeviceAnnouncementsService
  ) {}

  async retentionStatus(user: CurrentUser) {
    authorize(user);
    return {
      policy: this.telemetry.policy,
      queue: await this.telemetry.queueState()
    };
  }

  async stores(user: CurrentUser) {
    authorize(user);
    const stores = await this.prisma.v2Store.findMany({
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
            wallpaperId: true,
            wallpaperStatus: true,
            wallpaperUpdatedAt: true,
            credentialHash: true
          }
        }
      }
    });
    const credentials = stores.flatMap((store) =>
      store.deviceTerminals.flatMap(({ credentialHash }) =>
        credentialHash ? [credentialHash] : []
      )
    );
    const states = await this.telemetry.presences(credentials);
    return stores.map((store) => ({
      ...store,
      deviceTerminals: store.deviceTerminals.map(
        ({ credentialHash, ...terminal }) => {
          const state = credentialHash ? states.get(credentialHash) : undefined;
          return {
            ...terminal,
            enabled: credentialHash !== null,
            lastSeenAt: state ? new Date(state.seen) : terminal.lastSeenAt,
            version: state?.version ?? terminal.version
          };
        }
      )
    }));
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

  async points(
    user: CurrentUser,
    id: string,
    capture?: string,
    requestedRange?: string
  ) {
    authorize(user);
    const terminal = await this.getTerminal(this.prisma, id);
    const now = new Date();
    const range = historyRange(requestedRange);
    const policy = this.telemetry.policy;
    const rawCutoff = new Date(+now - policy.captureDays * DAY);
    const select = {
      at: true,
      kind: true,
      captureId: true,
      trigger: true,
      payload: true
    } as const;
    const [recent, summaries, legacy, active, states, history, diagnostics] =
      await Promise.all([
        capture
          ? this.prisma.v2DeviceTelemetry.findMany({
              where: {
                terminalId: id,
                captureId: capture,
                at: { gte: rawCutoff }
              },
              orderBy: { at: 'desc' },
              take: 600,
              select
            })
          : terminal.deviceId
            ? this.telemetry.hot(id, terminal.deviceId, now)
            : [],
        this.prisma.v2DeviceCaptureSummary.findMany({
          where: {
            terminalId: id,
            lastAt: { gte: new Date(+now - policy.summaryDays * DAY) }
          },
          orderBy: { lastAt: 'desc' },
          take: 20
        }),
        this.prisma.v2DeviceTelemetry.groupBy({
          where: {
            terminalId: id,
            at: { gte: rawCutoff },
            kind: { not: 'normal' }
          },
          by: ['captureId', 'kind', 'trigger'],
          _max: { at: true },
          orderBy: { _max: { at: 'desc' } },
          take: 20
        }),
        this.active(this.prisma, terminal.activeDiagnosticId, now),
        this.telemetry.presences(
          terminal.credentialHash ? [terminal.credentialHash] : []
        ),
        !capture && range !== 'live' && terminal.deviceId
          ? this.telemetry.history(id, terminal.deviceId, range, now)
          : null,
        this.prisma.v2DeviceDiagnostic.findMany({
          where: {
            terminalId: id,
            startedAt: { gte: new Date(+now - policy.summaryDays * DAY) }
          },
          orderBy: { startedAt: 'desc' },
          take: 20,
          select: { id: true, startedAt: true }
        })
      ]);
    // Recent pilot rows already on disk remain visible during their original lifetime.
    const points =
      !capture && !recent.length
        ? await this.prisma.v2DeviceTelemetry.findMany({
            where: {
              terminalId: id,
              kind: 'normal',
              at: { gte: new Date(+now - policy.hotMinutes * 60_000) }
            },
            orderBy: { at: 'desc' },
            take: 600,
            select
          })
        : recent;
    const state = terminal.credentialHash
      ? states.get(terminal.credentialHash)
      : undefined;
    const assessment = assessDeviceHealth(
      points.map((point) => ({
        at: point.at,
        kind: point.kind as DeviceHealthPoint['kind'],
        trigger: point.trigger ?? undefined,
        payload: point.payload as DeviceHealthPoint['payload']
      })),
      {
        now,
        scope: capture ? 'capture' : 'recent',
        deviceId: terminal.deviceId,
        lastSeenAt: state ? new Date(state.seen) : terminal.lastSeenAt,
        enabled: terminal.credentialHash !== null
      }
    );
    const captures = new Map(
      legacy.map((row) => [
        row.captureId,
        { ...row, rawAvailable: true, hasData: true }
      ])
    );
    for (const item of summaries)
      captures.set(item.captureId, {
        captureId: item.captureId,
        kind: item.kind,
        trigger: item.trigger,
        _max: { at: item.lastAt },
        rawAvailable: +item.lastAt >= +rawCutoff,
        hasData: true
      });
    for (const item of diagnostics) {
      if (!captures.has(item.id))
        captures.set(item.id, {
          captureId: item.id,
          kind: 'diagnostic',
          trigger: null,
          _max: { at: item.startedAt },
          rawAvailable: +item.startedAt >= +rawCutoff,
          hasData: false
        });
    }
    const selectedSummary = capture ? captures.get(capture) : undefined;
    const session = capture
      ? await this.prisma.v2DeviceDiagnostic.findFirst({
          where: { id: capture, terminalId: id },
          select: {
            startedAt: true,
            stoppedAt: true,
            expiresAt: true,
            frameWindows: { select: { slot: true, payload: true } }
          }
        })
      : null;
    return {
      points: history?.points ?? points.reverse(),
      captures: [...captures.values()]
        .sort((a, b) => +(b._max.at ?? 0) - +(a._max.at ?? 0))
        .slice(0, 20),
      active,
      assessment,
      diagnosticReport: session
        ? frameReport(
            session,
            session.frameWindows,
            points.map(({ at, payload }) => ({
              at,
              payload: payload as Prisma.InputJsonObject
            })),
            now
          )
        : null,
      history: history
        ? { from: history.from, to: history.to, seconds: history.seconds }
        : null,
      captureSummary: selectedSummary
        ? {
            ...selectedSummary,
            firstAt: summaries.find(({ captureId }) => captureId === capture)
              ?.firstAt
          }
        : null,
      retention: {
        hotMinutes: policy.hotMinutes,
        hourlyDays: policy.hourlyDays,
        captureDays: policy.captureDays,
        summaryDays: policy.summaryDays
      }
    };
  }

  private active(db: Prisma.TransactionClient, id: string | null, now: Date) {
    if (!id) return null;
    return db.v2DeviceDiagnostic.findFirst({
      where: { id, expiresAt: { gt: now }, stoppedAt: null },
      select: { id: true, startedAt: true, expiresAt: true }
    });
  }

  diagnostic(user: CurrentUser, id: string) {
    authorize(user);
    return this.prisma.$transaction(async (tx) => {
      const terminal = await this.getTerminal(tx, id);
      const states = await this.telemetry.presences(
        terminal.credentialHash ? [terminal.credentialHash] : []
      );
      const seen = terminal.credentialHash
        ? (states.get(terminal.credentialHash)?.seen ??
          +(terminal.lastSeenAt ?? 0))
        : 0;
      if (!seen || Date.now() - seen > DEVICE_OFFLINE_MS) {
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
    const credentialHash = deviceCredentialHash(authorization);
    const now = new Date();
    const registered = await this.prisma.v2DeviceTerminal.findFirst({
      where: { credentialHash, store: operating },
      select: {
        id: true,
        storeId: true,
        deviceId: true,
        activeDiagnosticId: true,
        wallpaperRevision: true,
        wallpaperId: true
      }
    });
    if (!registered) throw new UnauthorizedException('终端凭证无效');
    const { device, version, points } = parseDeviceIngest(raw, now);
    const frames = readFrameWindows((raw as { frames?: unknown }).frames);
    if (registered.deviceId && registered.deviceId !== device)
      throw new ConflictException('终端身份已变化，请重新配对');
    if (!(await this.telemetry.allowRequest(credentialHash)))
      throw new HttpException('终端上报过快，请稍后重试', 429);
    if (!registered.deviceId) {
      const binding = await this.prisma.v2DeviceTerminal.updateMany({
        where: {
          id: registered.id,
          credentialHash,
          deviceId: null,
          store: operating
        },
        data: { deviceId: device, version, lastSeenAt: now }
      });
      if (!binding.count)
        throw new ConflictException('终端状态变化，请稍后重试');
    }

    const [diagnostic, announcements] = await Promise.all([
      this.active(this.prisma, registered.activeDiagnosticId, now),
      (raw as { desktop?: unknown }).desktop === true
        ? this.announcements
            .deliver(
              registered.storeId,
              registered.id,
              now,
              (raw as { desktopImages?: unknown }).desktopImages === true
            )
            .catch(() => undefined)
        : undefined,
      this.writeFrames(registered.id, frames, now),
      this.writeCaptures(
        registered.id,
        points.filter(({ kind }) => kind !== 'normal'),
        now
      )
    ]);
    await this.telemetry.ingestNormal(
      registered.id,
      device,
      credentialHash,
      version,
      now,
      points.filter(({ kind }) => kind === 'normal')
    );
    return {
      serverAt: now,
      diagnostic,
      announcements,
      wallpaper: registered.wallpaperRevision
        ? {
            revision: registered.wallpaperRevision,
            assetId: registered.wallpaperId
          }
        : null
    };
  }

  private async writeFrames(
    terminalId: string,
    windows: DeviceFrameWindow[],
    now: Date
  ) {
    if (!windows.length) return;
    const sessions = await this.prisma.v2DeviceDiagnostic.findMany({
      where: {
        terminalId,
        id: {
          in: [...new Set(windows.map(({ diagnosticId }) => diagnosticId))]
        },
        expiresAt: {
          gte: new Date(+now - this.telemetry.policy.captureDays * DAY)
        }
      },
      select: { id: true, startedAt: true, stoppedAt: true, expiresAt: true }
    });
    const accepted = windows.flatMap(({ diagnosticId, slot, ...payload }) => {
      const session = sessions.find(({ id }) => id === diagnosticId);
      if (!session) return [];
      const start = +session.startedAt + slot * 10_000;
      if (
        start >= +(session.stoppedAt ?? session.expiresAt) ||
        start > +now + 5_000
      )
        return [];
      return [{ diagnosticId, slot, payload }];
    });
    if (accepted.length)
      await this.prisma.v2DeviceFrameWindow.createMany({
        data: accepted,
        skipDuplicates: true
      });
  }

  private async writeCaptures(
    terminalId: string,
    samples: DeviceSample[],
    now: Date
  ) {
    const cutoff = +now - this.telemetry.policy.captureDays * DAY;
    const grouped = new Map<string, DeviceSample[]>();
    for (const point of samples) {
      if (+point.at < cutoff) continue;
      const group = grouped.get(point.captureId) ?? [];
      if (!group.length || point.kind === group[0].kind) group.push(point);
      grouped.set(point.captureId, group);
    }
    if (!grouped.size) return;
    await this.prisma.$transaction(async (tx) => {
      for (const [captureId, points] of grouped) {
        const { kind, trigger } = points[0];
        const existing = await tx.v2DeviceCaptureSummary.findUnique({
          where: { terminalId_captureId: { terminalId, captureId } }
        });
        if (existing && existing.kind !== kind) continue;
        let allowed = points;
        if (kind === 'diagnostic') {
          const session = await tx.v2DeviceDiagnostic.findFirst({
            where: { terminalId, id: captureId }
          });
          if (!session) continue;
          allowed = points.filter(
            ({ at }) =>
              at >= session.startedAt &&
              at <= (session.stoppedAt ?? session.expiresAt)
          );
        } else {
          const earliest =
            existing?.firstAt ??
            points.reduce(
              (first, item) => (item.at < first ? item.at : first),
              points[0].at
            );
          if (
            !(await this.telemetry.allowAnomaly(
              terminalId,
              captureId,
              earliest
            ))
          )
            continue;
          allowed = points.filter(
            ({ at }) => +at >= +earliest - 60_000 && +at <= +earliest + 210_000
          );
          if (
            existing &&
            allowed.some(({ at }) => +at < +existing.lastAt - 210_000)
          )
            continue;
        }
        if (!allowed.length) continue;
        const firstAt = new Date(Math.min(...allowed.map(({ at }) => +at)));
        const lastAt = new Date(Math.max(...allowed.map(({ at }) => +at)));
        await tx.v2DeviceTelemetry.createMany({
          data: allowed.map((point) => ({
            ...point,
            terminalId,
            at: new Date(Math.floor(+point.at / 1000) * 1000)
          })),
          skipDuplicates: true
        });
        await tx.$executeRaw`
          INSERT INTO v2_device_capture_summaries (terminal_id, capture_id, kind, \`trigger\`, first_at, last_at)
          VALUES (${terminalId}, ${captureId}, ${kind}, ${trigger ?? null}, ${firstAt}, ${lastAt})
          AS incoming
          ON DUPLICATE KEY UPDATE
            first_at = LEAST(incoming.first_at, v2_device_capture_summaries.first_at),
            last_at = GREATEST(incoming.last_at, v2_device_capture_summaries.last_at)
        `;
      }
    });
  }
}
