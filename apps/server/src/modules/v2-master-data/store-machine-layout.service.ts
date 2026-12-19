import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { HARDWARE_TYPES, type CurrentUser, type HardwareType, type StoreAreaHardwareResult, type StoreMachineArea, type StoreMachineHardwareLink, type StoreMachineLayout, type StoreMachineRate } from '@bluecat/shared';
import { PrismaService } from '../../database/prisma.service';
import { V2OperationsService } from '../v2-operations/v2-operations.service';
import { HardwareLibraryService } from './hardware-library.service';
import type { HardwareListDto } from './hardware-library.dto';

const machineKey = (value: string) => value.trim().toUpperCase();
export function storeMachineAssetCode(storeId: string, machineNumber: string) {
  return 'PC-' + createHash('sha256').update(JSON.stringify([storeId, machineKey(machineNumber)]))
    .digest('hex').slice(0, 20).toUpperCase();
}
type Snapshot = Pick<StoreMachineLayout, 'capturedAt' | 'areas'>;
type AssignmentUnit = { id: string; type: HardwareType; brand: string | null; model: string; assetNumber: string };
type AssignmentModel = Pick<AssignmentUnit, 'type' | 'brand' | 'model'> & { specification: string | null };
const modelKey = ({ type, brand, model, specification }: AssignmentModel) => JSON.stringify([type, brand, model, specification]);

function assignmentData(storeId: string, machineNumber: string, unit: AssignmentUnit, assignedBy: string) {
  return {
    storeId, machineNumber, hardwareUnitId: unit.id, hardwareType: unit.type,
    hardwareLabel: [unit.brand, unit.model].filter(Boolean).join(' '), hardwareNumber: unit.assetNumber, assignedBy
  };
}

function projectLink({ id, machineNumber, hardwareUnitId, hardwareType, hardwareLabel, hardwareNumber }:
  Omit<StoreMachineHardwareLink, 'hardwareType'> & { hardwareType: string }): StoreMachineHardwareLink {
  return { id, machineNumber, hardwareUnitId, hardwareType: hardwareType as HardwareType, hardwareLabel, hardwareNumber };
}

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
      isRoom: typeof area.isRoom === 'boolean' ? area.isRoom : null,
      roomRates: area.isRoom === true && Array.isArray(area.roomRates) && area.roomRates.every(validRate) ? area.roomRates : null,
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
    const [source, assignments, inventory] = await Promise.all([
      this.readSource(externalStoreId),
      this.prisma.v2StoreMachineHardware.findMany({ where: { storeId }, orderBy: { assignedAt: 'asc' } }),
      this.hardware.listStoreInventory(storeId).catch(() => null)
    ]);
    const labels = assignments.length ? await this.hardware.labels(assignments.map(a => a.hardwareUnitId)).catch(() => null) : null;
    const assignedInventory = inventory?.length ? await this.prisma.v2StoreMachineHardware.findMany({
      where: { hardwareUnitId: { in: inventory.map((unit) => unit.id) } }, select: { hardwareUnitId: true }
    }) : [];
    const linked = new Set(assignedInventory.map((row) => row.hardwareUnitId));
    return {
      ...source,
      assetCodes: Object.fromEntries([...new Set([
        ...source.areas.flatMap((area) => area.machines), ...assignments.map((link) => link.machineNumber)
      ])].map((machine) => [machine, storeMachineAssetCode(storeId, machine)])),
      inventoryAvailable: inventory !== null,
      inventoryAssets: inventory?.filter((unit) => !linked.has(unit.id)).map((unit) => ({
        section: unit.batch.inventorySection!, code: unit.assetCode!, type: unit.type, label: [unit.brand, unit.model].filter(Boolean).join(' ')
      })),
      links: assignments.map(a => projectLink({ ...a, hardwareLabel: labels?.get(a.hardwareUnitId) ?? a.hardwareLabel }))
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
    const data = assignmentData(storeId, number, unit, user.id);
    try {
      return await this.withAssignmentLock(storeId, (tx) => replaceLinkId ?
        this.replaceHardware(tx, data, replaceLinkId) : tx.v2StoreMachineHardware.create({ data }));
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      if (replaceLinkId) throw new ConflictException('这件硬件已关联，请选择其他设备');
      const linked = await this.prisma.v2StoreMachineHardware.findUnique({ where: { hardwareUnitId: unit.id } });
      if (linked?.storeId === storeId && linked.machineNumber === number) return linked;
      throw new ConflictException('这件硬件已关联其他机位，请先解除原关联');
    }
  }

  async listHardwareModels(storeId: string, query: HardwareListDto, user: CurrentUser) {
    this.assertManage(user);
    await this.storeSource(storeId, user);
    if (!query.type) throw new BadRequestException('请选择硬件类型');
    return this.hardware.listAssignmentModels(query, user);
  }

  async applyAreaHardware(storeId: string, areaId: string, selection: {
    sourceMachineNumber?: string; hardwareUnitId?: string; replaceExisting?: boolean
  }, user: CurrentUser): Promise<StoreAreaHardwareResult> {
    this.assertManage(user);
    if (Boolean(selection.sourceMachineNumber) === Boolean(selection.hardwareUnitId) ||
        (selection.replaceExisting && !selection.hardwareUnitId))
      throw new BadRequestException('请选择一个硬件型号或一台样板机位');
    const layout = await this.readSource(await this.storeSource(storeId, user));
    const source = selection.sourceMachineNumber ? machineKey(selection.sourceMachineNumber) : null;
    const area = layout.areas.find((candidate) => candidate.areaId === areaId);
    const counts = new Map<string, number>();
    for (const candidate of layout.areas) {
      for (const machine of candidate.machines) counts.set(machine, (counts.get(machine) ?? 0) + 1);
    }
    if (!area?.machines.length || (source !== null && counts.get(source) !== 1) || area.machines.some((machine) => counts.get(machine) !== 1))
      throw new BadRequestException('区域或样板机位未同步，或机器号在多个区域重复');

    const targets = area.machines.filter((machine) => machine !== source);
    try {
      return await this.withAssignmentLock(storeId, async (tx) => {
        const existing = await tx.v2StoreMachineHardware.findMany({
          where: { storeId, machineNumber: { in: source ? [source, ...targets] : targets } },
          select: { id: true, machineNumber: true, hardwareType: true, hardwareUnitId: true }
        });
        const sourceIds = selection.hardwareUnitId ? [selection.hardwareUnitId] :
          existing.filter((link) => link.machineNumber === source).map((link) => link.hardwareUnitId);
        if (!sourceIds.length) throw new BadRequestException('请先为样板机位关联硬件');
        const sourceModels = await this.hardware.findAssignmentModels(sourceIds, user);
        if (sourceModels.length !== sourceIds.length) throw new ConflictException('样板机位的硬件记录已变更，请重新选择');

        const selectedModel = sourceModels[0];
        const previous = selection.replaceExisting ? existing.filter((link) => link.hardwareType === selectedModel.type) : [];
        const registeredModels = previous.length ? await this.hardware.findAssignmentModels(previous.map((link) => link.hardwareUnitId), user) : [];
        const previousModels = new Map(registeredModels.map((model) => [model.id, modelKey(model)]));
        const removedLinks = previous.filter((link) => previousModels.get(link.hardwareUnitId) !== modelKey(selectedModel));
        const occupied = new Set(existing.map((link) => JSON.stringify([link.machineNumber, link.hardwareType])));
        const models = new Map<string, { model: AssignmentModel; targets: string[] }>();
        for (const { type, brand, model: modelName, specification } of sourceModels) {
          const model = { type, brand, model: modelName, specification };
          const availableTargets = targets.filter((machine) => !occupied.has(JSON.stringify([machine, model.type])));
          if (selection.replaceExisting) availableTargets.push(...removedLinks.map((link) => link.machineNumber));
          if (!availableTargets.length) continue;
          const key = modelKey(model);
          const previous = models.get(key);
          if (previous) previous.targets.push(...availableTargets);
          else models.set(key, { model, targets: availableTargets });
        }
        if (!models.size) return { links: [], machineCount: 0 };

        const stock = await this.hardware.listAssignmentUnits([...models.values()].map((entry) => entry.model), user);
        const busy = new Set<string>();
        for (let offset = 0; offset < stock.length; offset += 3000) {
          const linked = await tx.v2StoreMachineHardware.findMany({
            where: { hardwareUnitId: { in: stock.slice(offset, offset + 3000).map((unit) => unit.id) } },
            select: { hardwareUnitId: true }
          });
          for (const link of linked) busy.add(link.hardwareUnitId);
        }
        const free = new Map<string, typeof stock>();
        for (const unit of stock) {
          if (busy.has(unit.id)) continue;
          const key = modelKey(unit);
          const units = free.get(key) ?? [];
          units.push(unit);
          free.set(key, units);
        }
        const assignments = [...models].flatMap(([key, { model, targets }]) => {
          const units = free.get(key) ?? [];
          if (units.length < targets.length) {
            const label = [model.brand, model.model, model.specification].filter(Boolean).join(' ');
            throw new ConflictException(`${HARDWARE_TYPES[model.type]} ${label} 库存不足，需要 ${targets.length} 件，可用 ${units.length} 件`);
          }
          return targets.map((machine, index) => assignmentData(storeId, machine, units[index], user.id));
        });
        const removedLinkIds = removedLinks.map((link) => link.id);
        if (removedLinkIds.length) await tx.v2StoreMachineHardware.deleteMany({ where: { storeId, id: { in: removedLinkIds } } });
        await tx.v2StoreMachineHardware.createMany({ data: assignments });
        const links = await tx.v2StoreMachineHardware.findMany({
          where: { storeId, hardwareUnitId: { in: assignments.map((row) => row.hardwareUnitId) } }
        });
        return { links: links.map(projectLink), removedLinkIds, machineCount: new Set(links.map((link) => link.machineNumber)).size };
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !['P2002', 'P2034'].includes(error.code)) throw error;
      throw new ConflictException('库存或机位关联刚刚更新，请重新应用通用配置');
    }
  }

  private async replaceHardware(tx: Prisma.TransactionClient, data: ReturnType<typeof assignmentData>, linkId: string) {
    const scope = { storeId: data.storeId, machineNumber: data.machineNumber };
    const removed = await tx.v2StoreMachineHardware.deleteMany({
      where: { ...scope, id: linkId, hardwareType: data.hardwareType }
    });
    if (removed.count) return tx.v2StoreMachineHardware.create({ data });
    const previous = await tx.v2StoreMachineHardware.findUnique({ where: { id: linkId }, select: { id: true } });
    if (!previous) {
      const current = await tx.v2StoreMachineHardware.findFirst({ where: { ...scope, hardwareUnitId: data.hardwareUnitId } });
      if (current) return current;
    }
    throw new ConflictException('原关联已变更或硬件类型不匹配，请刷新机位后重试');
  }

  async remove(storeId: string, linkId: string, user: CurrentUser) {
    this.assertManage(user);
    await this.storeSource(storeId, user);
    const result = await this.withAssignmentLock(storeId, (tx) =>
      tx.v2StoreMachineHardware.deleteMany({ where: { storeId, id: linkId } }));
    if (!result.count) throw new NotFoundException('硬件关联不存在');
    return { removed: true };
  }

  private withAssignmentLock<T>(storeId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(async (tx) => {
      // Use the same lock for individual edits and area-wide allocation.
      const stores = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM v2_stores
        WHERE id = ${storeId} AND deleted_at IS NULL AND status <> 'CLOSED' FOR UPDATE`;
      if (!stores.length) throw new NotFoundException('门店不存在或已闭店');
      return work(tx);
    }, { timeout: 15_000 });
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
