import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  type OnModuleDestroy
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient } from '@bluecat/hardware-prisma';
import type { CurrentUser, HardwareLibraryResult, HardwareUnitView, StoreHardwareModelOptions } from '@bluecat/shared';
import {
  type CatalogDto,
  type BindDto,
  hardwareBatchLimit,
  type CreateHardwarePurchaseDto,
  type HardwareListDto,
  type UpdateHardwareUnitDto
} from './hardware-library.dto';

const pageSize = 25;
const includeBatch = {
  batch: { select: { batchNumber: true, purchasedOn: true, inventoryLocation: true, inventorySection: true } }
} as const;
const nonAssignableSections = ['吧台', '待核对机位'];
const assignableStock = {
  OR: [{ batch: { inventorySection: null } }, { batch: { inventorySection: { notIn: nonAssignableSections } } }]
} satisfies Prisma.V2HardwareUnitWhereInput;
type Unit = Prisma.V2HardwareUnitGetPayload<{ include: typeof includeBatch }>;
type AssignmentModel = Pick<Unit, 'type' | 'brand' | 'model' | 'specification'>;

const shanghaiDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

function checkedDate(value: string, latest: string, label: string) {
  const date = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(+date) || date.toISOString().slice(0, 10) !== value || value < '1900-01-01' || value > latest)
    throw new BadRequestException(`${label}无效或晚于今天`);
  return date;
}

@Injectable()
export class HardwareLibraryService implements OnModuleDestroy {
  private client?: PrismaClient;

  constructor(private readonly config: ConfigService) {}

  async onModuleDestroy() {
    await this.client?.$disconnect();
  }

  async catalog(user: CurrentUser) {
    const db = this.database(user);
    const [categories, models] = await db.$transaction([
      db.v2HardwareCategory.findMany({ orderBy: { name: 'asc' } }),
      db.v2HardwareCatalog.findMany({
        include: { category: true, _count: { select: { units: true } } },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }]
      })
    ]);
    return {
      categories,
      models: models.map((row) => ({
        id: row.id,
        category: row.category.name,
        type: row.category.type,
        brand: row.brand,
        model: row.model,
        specification: row.specification,
        estimatedPrice: row.estimatedPrice?.toNumber() ?? null,
        valuation: row.valuation?.toNumber() ?? null,
        count: row._count.units
      }))
    };
  }

  async saveCatalog(dto: CatalogDto, user: CurrentUser, id?: string) {
    const db = this.database(user);
    const name = dto.category.trim(),
      brand = dto.brand.trim(),
      model = dto.model.trim();
    if (!name || !brand || !model) throw new BadRequestException('请填写分类、厂商品牌与型号');
    try {
      return await db.$transaction(
        async (tx) => {
          const category = await tx.v2HardwareCategory.upsert({
            where: { name },
            create: { name, type: dto.type },
            update: {}
          });
          if (category.type !== dto.type) throw new ConflictException('分类已有对应的机位类型，请刷新后选择');
          const description = { brand, model, specification: dto.specification.trim() };
          const data = {
            ...description,
            categoryId: category.id,
            estimatedPrice: dto.estimatedPrice ?? null,
            valuation: dto.valuation ?? null,
            updatedBy: user.id
          };
          if (!id) {
            const item = await tx.v2HardwareCatalog.create({ data, select: { id: true } });
            if (dto.scope) await this.bindWith(tx, { ...dto.scope, catalogId: item.id }, user);
            return item;
          }
          const previous = await tx.v2HardwareCatalog.findUnique({ where: { id }, include: { category: true } });
          if (!previous) throw new NotFoundException('该基础数据不存在');
          if (previous.category.type !== category.type && (await tx.v2HardwareUnit.count({ where: { catalogId: id } })))
            throw new ConflictException('已绑定资产，不能改变机位硬件类型');
          await tx.v2HardwareCatalog.update({ where: { id }, data });
          if (
            previous.brand !== brand ||
            previous.model !== model ||
            previous.specification !== description.specification
          )
            await tx.v2HardwareUnit.updateMany({
              where: { catalogId: id },
              data: {
                ...description,
                specification: description.specification || null,
                updatedBy: user.id
              }
            });
          return { id };
        },
        { isolationLevel: 'Serializable', timeout: 15000 }
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('已有相同的分类、品牌、型号和说明，请直接选择');
      throw error;
    }
  }

  private filter(query: HardwareListDto): Prisma.V2HardwareUnitWhereInput {
    const terms = query.search?.trim().split(/\s+/).filter(Boolean) ?? [];
    return {
      type: query.type,
      AND: terms.map((term) => {
        const text = { contains: term.replace(/[\\%_]/g, '\\$&') };
        return {
          OR: [
            { brand: text },
            { model: text },
            { specification: text },
            { assetCode: text },
            { serialNumber: text },
            { batch: { batchNumber: text } },
            { batch: { inventoryLocation: text } },
            { catalog: { category: { name: text } } }
          ]
        };
      })
    };
  }

  async groups(query: HardwareListDto, user: CurrentUser) {
    const rows = await this.database(user).v2HardwareUnit.groupBy({
      by: ['catalogId', 'type', 'brand', 'model', 'specification'],
      where: this.filter(query),
      _min: { id: true },
      _count: { _all: true },
      orderBy: [{ type: 'asc' }, { model: 'asc' }]
    });
    return rows.map(({ _min, _count, ...item }) => ({ ...item, id: _min.id!, count: _count._all }));
  }

  private async groupFilter(db: Prisma.TransactionClient, query: HardwareListDto) {
    const where = this.filter(query);
    if (!query.group) return where;
    const row = await db.v2HardwareUnit.findUnique({
      where: { id: query.group },
      select: { catalogId: true, type: true, brand: true, model: true, specification: true }
    });
    if (!row) throw new NotFoundException('资产分组已更新，请刷新');
    return { ...where, ...row };
  }

  async bind(dto: BindDto, user: CurrentUser) {
    const db = this.database(user);
    return db.$transaction((tx) => this.bindWith(tx, dto, user), { isolationLevel: 'Serializable', timeout: 15000 });
  }

  private async bindWith(tx: Prisma.TransactionClient, dto: BindDto, user: CurrentUser) {
    const target = await tx.v2HardwareCatalog.findUnique({ where: { id: dto.catalogId }, include: { category: true } });
    if (!target) throw new NotFoundException('请选择硬件基础数据');
    const requested = new Set(dto.groups);
    if ([dto.ids?.length, dto.group, requested.size].filter(Boolean).length !== 1)
      throw new BadRequestException('请选择资产并指定唯一的绑定范围');
    const where = requested.size
      ? this.filter({ ...dto, type: target.category.type })
      : dto.ids?.length
        ? { id: { in: dto.ids } }
        : await this.groupFilter(tx, dto);

    const candidates = await tx.v2HardwareUnit.groupBy({
      by: ['catalogId', 'type', 'brand', 'model', 'specification'],
      where,
      _min: { id: true },
      _count: { _all: true }
    });
    // Match the representatives from the complete filtered ledger, independent of UI pagination.
    const rows = candidates.filter((row) => !requested.size || requested.has(row._min.id!));
    if (requested.size && rows.length !== requested.size) throw new ConflictException('分组已变化，请刷新核对');
    const count = rows.reduce((n, r) => n + r._count._all, 0);
    if (!count || count !== dto.count || (dto.ids?.length && dto.ids.length !== count))
      throw new ConflictException('资产范围已变化，请刷新核对');
    for (const { _count, _min, ...source } of rows) {
      if (source.catalogId === target.id) continue;
      if (source.type !== target.category.type) throw new ConflictException('请选择相同机位类型的基础数据');
      await tx.v2HardwareUnit.updateMany({
        where: { AND: [where, source] },
        data: {
          catalogId: target.id,
          brand: target.brand,
          model: target.model,
          specification: target.specification || null,
          ...(!source.catalogId ? { originalDescription: source } : {}),
          updatedBy: user.id
        }
      });
    }
    return { count };
  }

  async list(query: HardwareListDto, user: CurrentUser): Promise<HardwareLibraryResult> {
    const db = this.database(user);
    const where = await this.groupFilter(db, query);
    const [total, rows] = await db.$transaction([
      db.v2HardwareUnit.count({ where }),
      db.v2HardwareUnit.findMany({
        where,
        include: includeBatch,
        orderBy: [{ batch: { purchasedOn: 'desc' } }, { batchId: 'desc' }, { position: 'asc' }],
        skip: (query.page - 1) * pageSize,
        take: pageSize
      })
    ]);
    return {
      total,
      page: query.page,
      pageSize,
      asOf: shanghaiDate.format(new Date()),
      categories: [],
      rows: rows.map((row) => this.view(row))
    };
  }

  async createPurchase(dto: CreateHardwarePurchaseDto, user: CurrentUser) {
    const db = this.database(user);
    const purchasedOn = checkedDate(dto.purchasedOn, shanghaiDate.format(new Date()), '采购日期');
    const manualNumber = dto.batchNumber?.trim().toUpperCase();
    if (manualNumber && (manualNumber.length > 64 || /[\u0000-\u001f\u007f]/u.test(manualNumber)))
      throw new BadRequestException('请填写有效的采购批次编号');
    const suffix = (dto.submissionId ?? randomUUID()).replace(/-/g, '').slice(0, 16).toUpperCase();
    const batchNumber = manualNumber || `HW-${dto.purchasedOn.replace(/-/g, '')}-${suffix}`;
    const unitCount = dto.lines.reduce((total, line) => total + line.quantity, 0);
    if (unitCount < 1 || unitCount > hardwareBatchLimit)
      throw new BadRequestException(`每个采购批次最多登记 ${hardwareBatchLimit} 件硬件`);
    const lines = dto.lines.map((line) => {
      const serialNumber = line.serialNumber?.trim() || null;
      if (line.quantity > 1 && serialNumber) throw new BadRequestException('同型号多件录入后，可逐件补填序列号');
      return {
        catalogId: line.catalogId,
        quantity: line.quantity,
        notes: line.notes?.trim() || null,
        serialNumber,
        unitPrice: line.unitPrice
      };
    });
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([dto.purchasedOn, lines]))
      .digest('hex');
    let position = 0;
    const units = lines.flatMap(({ quantity, ...line }) =>
      Array.from({ length: quantity }, () => {
        position += 1;
        return { ...line, position, assetCode: this.assetNumber(batchNumber, position), updatedBy: user.id };
      })
    );
    try {
      const batch = await db.$transaction(
        async (tx) => {
          const existing = await tx.v2HardwarePurchaseBatch.findUnique({
            where: { batchNumber },
            select: { id: true, fingerprint: true }
          });
          if (existing) {
            if (existing.fingerprint !== fingerprint) throw new ConflictException('采购批次编号已存在，请核对原批次');
            return { id: existing.id, batchNumber, unitCount, replayed: true };
          }
          const models = await tx.v2HardwareCatalog.findMany({
            where: { id: { in: lines.map((l) => l.catalogId) } },
            include: { category: true }
          });
          const data = units.map((unit) => {
            const item = models.find((m) => m.id === unit.catalogId);
            if (!item) throw new NotFoundException('请选择有效的硬件基础数据');
            return {
              ...unit,
              type: item.category.type,
              brand: item.brand,
              model: item.model,
              specification: item.specification || null,
              usefulLifeMonths: 36,
              residualPercent: 10,
              originalDescription: { brand: item.brand, model: item.model, specification: item.specification }
            };
          });
          const saved = await tx.v2HardwarePurchaseBatch.create({
            data: {
              batchNumber,
              purchasedOn,
              fingerprint,
              unitCount,
              createdBy: user.id,
              units: { createMany: { data } }
            },
            select: { id: true, batchNumber: true, unitCount: true }
          });
          return { ...saved, replayed: false };
        },
        { isolationLevel: 'Serializable', timeout: 15000 }
      );
      return { ...batch, assetCodes: units.map((unit) => unit.assetCode) };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const batch = await db.v2HardwarePurchaseBatch.findUnique({
        where: { batchNumber },
        select: { id: true, batchNumber: true, unitCount: true, fingerprint: true }
      });
      if (!batch || batch.fingerprint !== fingerprint) throw new ConflictException('采购批次编号已存在，请核对原批次');
      return {
        id: batch.id,
        batchNumber: batch.batchNumber,
        unitCount: batch.unitCount,
        replayed: true,
        assetCodes: units.map((unit) => unit.assetCode)
      };
    }
  }

  async updateUnit(id: string, dto: UpdateHardwareUnitDto, user: CurrentUser) {
    return this.database(user).$transaction(
      async (tx) => {
        if (dto.catalogId) await this.bindWith(tx, { page: 1, ids: [id], count: 1, catalogId: dto.catalogId }, user);
        return this.view(
          await tx.v2HardwareUnit.update({
            where: { id },
            include: includeBatch,
            data: { serialNumber: dto.serialNumber.trim() || null, notes: dto.notes.trim() || null, updatedBy: user.id }
          })
        );
      },
      { isolationLevel: 'Serializable' }
    );
  }

  async labels(ids: string[]) {
    const units = await this.connection().v2HardwareUnit.findMany({
      where: { id: { in: ids }, catalogId: { not: null } },
      select: { id: true, brand: true, model: true }
    });
    return new Map(units.map((u) => [u.id, [u.brand, u.model].filter(Boolean).join(' ')]));
  }

  async findAssignmentUnit(id: string, user: CurrentUser) {
    const unit = await this.database(user).v2HardwareUnit.findUnique({ where: { id }, include: includeBatch });
    if (!unit) throw new NotFoundException('硬件基础配置库中没有这件设备');
    if (unit.batch.inventorySection && nonAssignableSections.includes(unit.batch.inventorySection))
      throw new ConflictException(`这件设备已登记在${unit.batch.inventorySection}，暂不可分配`);
    return this.view(unit);
  }

  async findAssignmentModels(ids: string[], user: CurrentUser) {
    return this.database(user).v2HardwareUnit.findMany({
      where: { id: { in: ids } },
      select: { id: true, type: true, brand: true, model: true, specification: true }
    });
  }

  async listAssignmentModels(query: HardwareListDto, user: CurrentUser): Promise<StoreHardwareModelOptions> {
    const search = query.search?.trim();
    const models = await this.database(user).v2HardwareUnit.groupBy({
      by: ['brand', 'model', 'specification'],
      where: {
        ...assignableStock,
        type: query.type,
        ...(search
          ? {
              AND: [
                {
                  OR: [
                    { brand: { contains: search } },
                    { model: { contains: search } },
                    { specification: { contains: search } }
                  ]
                }
              ]
            }
          : {})
      },
      _min: { id: true },
      orderBy: [{ model: 'asc' }, { brand: 'asc' }, { specification: 'asc' }],
      skip: (query.page - 1) * pageSize,
      take: pageSize + 1
    });
    return {
      rows: models
        .slice(0, pageSize)
        .map(({ _min, brand, model, specification }) => ({ id: _min.id!, brand, model, specification })),
      hasMore: models.length > pageSize
    };
  }

  async listAssignmentUnits(models: AssignmentModel[], user: CurrentUser) {
    const rows = await this.database(user).v2HardwareUnit.findMany({
      where: { ...assignableStock, AND: [{ OR: models }] },
      select: {
        id: true,
        type: true,
        brand: true,
        model: true,
        specification: true,
        position: true,
        assetCode: true,
        batch: { select: { batchNumber: true } }
      },
      orderBy: [{ batch: { purchasedOn: 'asc' } }, { batchId: 'asc' }, { position: 'asc' }]
    });
    return rows.map(({ batch, position, assetCode, ...unit }) => ({
      ...unit,
      assetNumber: assetCode ?? this.assetNumber(batch.batchNumber, position)
    }));
  }

  private assetNumber(batchNumber: string, position: number) {
    return `${batchNumber}-${String(position).padStart(3, '0')}`;
  }

  async listStoreInventory(storeId: string) {
    return this.connection().v2HardwareUnit.findMany({
      where: { batch: { inventoryStoreId: storeId, inventorySection: { not: null } }, assetCode: { not: null } },
      select: {
        id: true,
        assetCode: true,
        type: true,
        brand: true,
        model: true,
        batch: { select: { inventorySection: true } }
      },
      orderBy: [{ batchId: 'asc' }, { position: 'asc' }]
    });
  }

  private database(user: CurrentUser) {
    if (!user.roles.includes('super_admin')) throw new ForbiddenException('仅超级管理员可访问硬件基础配置库');
    return this.connection();
  }

  private connection() {
    if (this.client) return this.client;
    const hardware = this.config.get<string>('HARDWARE_DATABASE_URL')?.trim();
    if (!hardware) throw new ServiceUnavailableException('硬件数据库尚未配置');
    const store = this.config.get<string>('DATABASE_URL');
    try {
      const url = new URL(hardware);
      const database = decodeURIComponent(url.pathname.slice(1));
      const storeDatabase = store ? decodeURIComponent(new URL(store).pathname.slice(1)) : undefined;
      if (url.protocol !== 'mysql:' || !database || database.toLowerCase() === storeDatabase?.toLowerCase())
        throw new Error('invalid hardware database');
    } catch {
      throw new ServiceUnavailableException('请为硬件库配置独立的 MySQL 数据库');
    }
    this.client = new PrismaClient({ datasourceUrl: hardware });
    return this.client;
  }

  private view(unit: Unit): HardwareUnitView {
    const { purchasedOn, batchNumber, inventoryLocation } = unit.batch;
    return {
      id: unit.id,
      batchNumber,
      purchasedOn: purchasedOn?.toISOString().slice(0, 10) ?? null,
      inventoryLocation,
      assetNumber: unit.assetCode ?? this.assetNumber(batchNumber, unit.position),
      type: unit.type,
      brand: unit.brand,
      model: unit.model,
      specification: unit.specification,
      catalogId: unit.catalogId,
      unitPrice: unit.unitPrice?.toNumber() ?? null,
      serialNumber: unit.serialNumber,
      notes: unit.notes
    };
  }
}
