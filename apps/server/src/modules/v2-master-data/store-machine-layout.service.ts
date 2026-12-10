import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CurrentUser, HardwareType, StoreMachineArea, StoreMachineLayout, StoreMachineRate } from '@bluecat/shared';
import { PrismaService } from '../../database/prisma.service';
import { V2OperationsService } from '../v2-operations/v2-operations.service';
import { HardwareLibraryService } from './hardware-library.service';

const machineKey = (value: string) => value.trim().toUpperCase();
type Snapshot = Pick<StoreMachineLayout, 'capturedAt' | 'areas'>;

function validRate(rule: StoreMachineRate) {
  return rule && (rule.kind === 'HOURLY' || rule.kind === 'PACKAGE') &&
    typeof rule.name === 'string' && typeof rule.memberType === 'string' && typeof rule.period === 'string' &&
    typeof rule.amount === 'number' && Number.isFinite(rule.amount) && rule.amount >= 0;
}

export function machineLayoutSnapshot(body: Record<string, unknown>, externalStoreId: string): Snapshot | null {
  const areas = body.rows as StoreMachineArea[];
  const capturedAt = body.capturedAt;
  if (body.externalStoreId !== externalStoreId || !Array.isArray(areas))
    throw new Error('Machine layout scope does not match the request');
  if (!areas.length && !capturedAt) return null;
  if (typeof capturedAt !== 'string' || !Number.isFinite(Date.parse(capturedAt)) || !areas.length)
    throw new Error('Machine layout is missing its capture timestamp');
  const ids = new Set<string>();
  for (const area of areas) {
    if (!area || typeof area.areaId !== 'string' || !area.areaId || ids.has(area.areaId) ||
      typeof area.name !== 'string' || !area.name.trim() || !Array.isArray(area.machines) ||
      area.machines.some((number) => typeof number !== 'string' || !machineKey(number) || machineKey(number).length > 80))
      throw new Error('Invalid machine layout area');
    ids.add(area.areaId);
  }
  return {
    capturedAt,
    areas: areas.map((area) => ({
      areaId: area.areaId, name: area.name,
      machines: [...new Set(area.machines.map(machineKey))].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true })),
      rates: Array.isArray(area.rates) && area.rates.every(validRate) ? area.rates : null,
      ratesCapturedAt: typeof area.ratesCapturedAt === 'string' && Number.isFinite(Date.parse(area.ratesCapturedAt)) ? area.ratesCapturedAt : null
    }))
  };
}

@Injectable()
export class StoreMachineLayoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly operations: V2OperationsService,
    private readonly hardware: HardwareLibraryService
  ) {}

  async read(storeId: string, user: CurrentUser): Promise<StoreMachineLayout> {
    const externalStoreId = await this.storeSource(storeId, user);
    const [source, assignments] = await Promise.all([
      this.readSource(externalStoreId),
      this.prisma.v2StoreMachineHardware.findMany({ where: { storeId }, orderBy: { assignedAt: 'asc' } })
    ]);
    return {
      ...source,
      links: assignments.map(({ id, machineNumber, hardwareUnitId, hardwareType, hardwareLabel, hardwareNumber }) =>
        ({ id, machineNumber, hardwareUnitId, hardwareType: hardwareType as HardwareType, hardwareLabel, hardwareNumber }))
    };
  }

  async sync(storeId: string, user: CurrentUser) {
    this.assertManage(user);
    const externalStoreId = await this.storeSource(storeId, user);
    if (!externalStoreId) throw new BadRequestException('该门店尚未绑定 X 管家');
    const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
    await this.operations.runCollectorTask('machine_layout', date, `layout:${storeId}:${randomUUID()}`, externalStoreId, user.id);
    return this.read(storeId, user);
  }

  async assign(storeId: string, machineNumber: string, hardwareUnitId: string, user: CurrentUser, replaceLinkId?: string) {
    this.assertManage(user);
    const externalStoreId = await this.storeSource(storeId, user);
    const layout = await this.readSource(externalStoreId);
    const number = machineKey(machineNumber);
    const areas = layout.areas.filter((area) => area.machines.includes(number));
    if (layout.sourceStatus !== 'AVAILABLE' || areas.length !== 1)
      throw new BadRequestException('机位未同步或机器号在多个区域重复，请先核对 X 管家');
    const unit = await this.hardware.findAssignmentUnit(hardwareUnitId, user);
    const data = {
      storeId, machineNumber: number, hardwareUnitId: unit.id, hardwareType: unit.type,
      hardwareLabel: [unit.brand, unit.model].filter(Boolean).join(' '), hardwareNumber: unit.assetNumber, assignedBy: user.id
    };
    if (replaceLinkId) return this.replaceHardware(data, replaceLinkId);
    try {
      return await this.prisma.v2StoreMachineHardware.create({ data });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const linked = await this.prisma.v2StoreMachineHardware.findUnique({ where: { hardwareUnitId: unit.id } });
      if (linked?.storeId === storeId && linked.machineNumber === number) return linked;
      throw new ConflictException('这件硬件已关联其他机位，请先解除原关联');
    }
  }

  private async replaceHardware(data: Prisma.V2StoreMachineHardwareUncheckedCreateInput, linkId: string) {
    const scope = { storeId: data.storeId, machineNumber: data.machineNumber };
    try {
      return await this.prisma.$transaction(async (tx) => {
        const removed = await tx.v2StoreMachineHardware.deleteMany({
          where: { ...scope, id: linkId, hardwareType: data.hardwareType }
        });
        if (removed.count) return tx.v2StoreMachineHardware.create({ data });
        const previous = await tx.v2StoreMachineHardware.findUnique({ where: { id: linkId }, select: { id: true } });
        const current = await tx.v2StoreMachineHardware.findFirst({ where: { ...scope, hardwareUnitId: data.hardwareUnitId } });
        if (!previous && current) return current;
        throw new ConflictException('原关联已变更或硬件类型不匹配，请刷新机位后重试');
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      throw new ConflictException('这件硬件已关联，请选择其他设备');
    }
  }

  async remove(storeId: string, linkId: string, user: CurrentUser) {
    this.assertManage(user);
    await this.storeSource(storeId, user);
    const result = await this.prisma.v2StoreMachineHardware.deleteMany({ where: { storeId, id: linkId } });
    if (!result.count) throw new NotFoundException('硬件关联不存在');
    return { removed: true };
  }

  private async storeSource(storeId: string, user: CurrentUser) {
    if (!user.roles.includes('super_admin') && !user.accessibleStoreIds.includes(storeId))
      throw new ForbiddenException('无权查看该门店的区域设备');
    const store = await this.prisma.v2Store.findFirst({
      where: { id: storeId, deletedAt: null, status: { not: 'CLOSED' } },
      select: { dataSource: { select: { sourceSystem: true, externalStoreId: true } } }
    });
    if (!store) throw new NotFoundException('门店不存在或已闭店');
    return store.dataSource?.sourceSystem === 'X_MANAGER' ? store.dataSource.externalStoreId.trim().toUpperCase() : null;
  }

  private async readSource(externalStoreId: string | null): Promise<Omit<StoreMachineLayout, 'links'>> {
    if (!externalStoreId) return { sourceStatus: 'UNMAPPED', capturedAt: null, areas: [] };
    try {
      const snapshot = machineLayoutSnapshot(await this.operations.readStoreMachineLayout(externalStoreId), externalStoreId);
      return snapshot ? { sourceStatus: 'AVAILABLE', ...snapshot } : { sourceStatus: 'EMPTY', capturedAt: null, areas: [] };
    } catch {
      return { sourceStatus: 'UNAVAILABLE', capturedAt: null, areas: [] };
    }
  }

  private assertManage(user: CurrentUser) {
    if (!user.roles.includes('super_admin')) throw new ForbiddenException('仅超级管理员可同步机位或维护硬件关联');
  }
}
