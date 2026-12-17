import { createHash, randomUUID } from 'node:crypto';
import {
  Logger, BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
  ServiceUnavailableException, type OnModuleDestroy
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient } from '@bluecat/hardware-prisma';
import type { HardwareType, MarketProgress, HardwareMarketReport, HardwareMarketRow, CurrentUser, HardwareLibraryResult, HardwarePartnerLinks, HardwareUnitView, StoreHardwareModelOptions } from '@bluecat/shared';
import { type AdoptRetailDto, type PricingEditDto, type PricingGroupDto, type MarketRunDto, hardwareBatchLimit, type CreateHardwarePurchaseDto, type HardwareListDto, type HardwarePartnerDto, type UpdateHardwareUnitDto } from './hardware-library.dto';

import { freshnessDays, identity, marketIndex, monday, validateMarketFeed } from './hardware-market';

const pageSize = 25;
const dayMilliseconds = 86_400_000;
const marketFreshnessDays = 90;
const includeBatch = { batch: { select: { batchNumber: true, purchasedOn: true, inventoryLocation: true, inventorySection: true } }, manufacturer: { select: { name: true } }, supplier: { select: { name: true } } } as const;
const nonAssignableSections = ['吧台', '待核对机位'];
const assignableStock = { OR: [{ batch: { inventorySection: null } }, { batch: { inventorySection: { notIn: nonAssignableSections } } }] } satisfies Prisma.V2HardwareUnitWhereInput;
type Unit = Prisma.V2HardwareUnitGetPayload<{ include: typeof includeBatch }>;
type AssignmentModel = Pick<Unit, 'type' | 'brand' | 'model' | 'specification'>;

const shanghaiDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
});

function checkedDate(value: string, latest: string, label: string) {
  const date = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(+date) || date.toISOString().slice(0, 10) !== value || value < '1900-01-01' || value > latest)
    throw new BadRequestException(`${label}无效或晚于今天`);
  return date;
}

export function estimateHardwareResidual(
  price: Prisma.Decimal, purchasedOn: Date, asOf: Date, lifeMonths: number, residualPercent: Prisma.Decimal
) {
  const end = new Date(purchasedOn);
  const originalDay = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + lifeMonths);
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(originalDay, last));
  const floor = price.mul(residualPercent).div(100);
  const duration = +end - +purchasedOn;
  const remaining = Math.max(0, Math.min(duration, +end - +asOf));
  return floor.plus(price.minus(floor).mul(remaining).div(duration)).toDecimalPlaces(2).toNumber();
}

@Injectable()
export class HardwareLibraryService implements OnModuleDestroy {
  private client?: PrismaClient;

  constructor(private readonly config: ConfigService) {}

  private marketTimer?: NodeJS.Timeout;
  private syncing?: Promise<void>;
  private checkedWeek = '';
  private marketSources: string[] = [];

  onModuleInit() {
    if (!this.config.get('HARDWARE_DATABASE_URL') || !this.config.get('app.bluecatBridgeReadToken')) return;
    const check = () => {
      const today = shanghaiDate.format(new Date());
      if (this.checkedWeek === monday(today)) return;
      void this.sync().catch(() => Logger.warn('硬件行情同步失败，将自动重试', 'HardwareLibrary'));
    };
    check();
    this.marketTimer = setInterval(check, 3600000);
    this.marketTimer.unref();
  }

  private sync() {
    if (!this.syncing) this.syncing = this.importMarket().finally(() => { this.syncing = undefined; });
    return this.syncing;
  }

  private async importMarket() {
    const base = this.config.get<string>('app.bluecatBridgeBaseUrl')?.replace(/(?:\/bridge\/bluecat)?\/?$/, '');
    const token = this.config.get<string>('app.bluecatBridgeReadToken');
    if (!base || !token) throw new ServiceUnavailableException('未配置行情采集服务');
    const response = await fetch(base + '/bridge/bluecat/v1/hardware/observations', {
      headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(20000), redirect: 'error'
    });
    if (!response.ok) throw new Error('Bridge HTTP ' + response.status);
    const today = shanghaiDate.format(new Date());
    const feed = validateMarketFeed(await response.json(), today);
    if (feed.rows.length) await this.connection().v2HardwareQuoteSnapshot.createMany({
      data: feed.rows.map(s => ({ source: s.source, week: s.week, evidence: s.evidence, revision: s.capturedAt, payload: s })),
      skipDuplicates: true
    });
    this.marketSources = feed.sources;
    const week = monday(today);
    if (feed.sources.length && feed.sources.every(source => feed.rows.some(s => s.week === week && s.source === source)))
      this.checkedWeek = week;
  }

  private job?: MarketProgress;
  private running?: Promise<void>;

  progress(user: CurrentUser) {
    this.database(user);
    return { job: this.job ?? null };
  }

  startRun(dto: MarketRunDto, user: CurrentUser) {
    this.database(user);
    if (this.job?.running) return this.job;
    if (!this.config.get('app.bluecatBridgeTaskControlToken') || !this.config.get('app.bluecatBridgeBaseUrl'))
      throw new ServiceUnavailableException('采集任务控制尚未配置');
    const routes: Partial<Record<HardwareType, string[]>> = {
      CPU: ['hcit-cpu', 'smhsw-cpu'], GPU: ['hcit-gpu', 'smhsw-gpu', 'laoxianka', '5ivideo'],
      MEMORY: ['hcit-memory'], MOTHERBOARD: ['hcit-motherboard']
    };
    const sources = dto.type ? routes[dto.type] : Object.values(routes).flat();
    if (!sources?.length) throw new BadRequestException('该分类暂无自动报价来源');
    const job: MarketProgress = { id: randomUUID(), running:true, type:dto.type, total:sources.length,
      completed:0, current:'', count:0, failed:[], models:[], quantity:0, matched:0 };
    this.job = job;
    this.running = this.runSources(job, sources, user).catch(() => {
      job.failed.push('库存匹配');
    }).finally(() => { job.running = false; job.current = ''; });
    return job;
  }

  private async runSources(job: MarketProgress, sources: string[], user: CurrentUser) {
    const db = this.database(user);
    const base = this.config.get<string>('app.bluecatBridgeBaseUrl')!.replace(/(?:\/bridge\/bluecat)?\/?$/, '');
    const token = this.config.get<string>('app.bluecatBridgeTaskControlToken');
    const units = await db.v2HardwareUnit.groupBy({ by:['type','model','brand','specification','pricingModel'], _count:{ _all:true } });
    for (const source of sources) {
      job.current = source;
      const type = source.includes('cpu') ? 'CPU' : source.includes('memory') ? 'MEMORY' :
        source.includes('motherboard') ? 'MOTHERBOARD' : 'GPU';
      const group = units.filter(u => u.type === type).sort((a,b) => b._count._all-a._count._all);
      job.models = group.slice(0,3).map(u => u.pricingModel || u.model);
      job.quantity = group.reduce((n,u) => n + u._count._all, 0);
      const id = randomUUID();
      try {
        const response = await fetch(base + '/bridge/bluecat/v1/hardware/refresh', {
          method:'POST', body: JSON.stringify({source}), redirect:'error', signal:AbortSignal.timeout(75000),
          headers:{Authorization:'Bearer '+token, 'Content-Type':'application/json', 'X-Operator-Id':user.id,
            'X-Request-Id':id, 'Idempotency-Key':id}
        });
        if (!response.ok) throw new Error('source failed');
        const today = shanghaiDate.format(new Date());
        const feed = validateMarketFeed(await response.json(), today);
        const snap = feed.rows[0];
        if (feed.rows.length !== 1 || snap.source !== source || snap.week !== monday(today)) throw new Error('scope mismatch');
        await db.v2HardwareQuoteSnapshot.createMany({ data:[{ source, week:snap.week, evidence:snap.evidence,
          revision:snap.capturedAt, payload:snap }], skipDuplicates:true });
        job.count += snap.rows.length;
        const index = await marketIndex(db,today);
        job.matched = units.reduce((n,u) => {
          if (job.type && u.type !== job.type) return n;
          const row = index.price(u);
          return n + (row.points.some(p => sources.slice(0, job.completed+1).includes(p.source) &&
            !job.failed.includes(p.source) && Date.parse(today)-Date.parse(p.observedOn) <= freshnessDays*dayMilliseconds) ? u._count._all : 0);
        },0);
      } catch { job.failed.push(source); }
      job.completed++;
    }
  }

  async pricingUnits(dto: PricingGroupDto, user: CurrentUser) {
    const rows = await this.database(user).v2HardwareUnit.findMany({where:{type:dto.type}, include:includeBatch});
    return rows.filter(r => identity(r).model === dto.model).map(r => ({ id:r.id, model:r.model, pricingModel:r.pricingModel,
      assetNumber:r.assetCode ?? this.assetNumber(r.batch.batchNumber,r.position), location:r.batch.inventoryLocation || '未登记位置' }));
  }

  async updatePricing(dto: PricingEditDto, user: CurrentUser) {
    const db = this.database(user);
    const pricingModel = dto.pricingModel.trim();
    if (pricingModel && identity({type:dto.type, model:pricingModel}).missing)
      throw new BadRequestException('请补齐具体型号和必要规格');
    return db.$transaction(async tx => {
      const ids = [...new Set(dto.ids)].sort();
      await tx.$queryRaw`SELECT id FROM v2_hardware_units WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
      const rows = await tx.v2HardwareUnit.findMany({where:{id:{in:ids}}});
      if (rows.length !== ids.length || rows.some(r=>r.type !== dto.type || identity(r).model !== dto.model))
        throw new ConflictException('型号已变化，请刷新后重试');
      if (rows.some(r => r.estimatedOriginal !== null && identity({...r, pricingModel:pricingModel || null}).key !== identity(r).key))
        throw new ConflictException('已采纳估算原值，请先撤销采纳再更换匹配型号');
      return tx.v2HardwareUnit.updateMany({ where:{id:{in:ids}}, data:{pricingModel:pricingModel || null, updatedBy:user.id} });
    });
  }

  async adoptRetail(id: string, dto: AdoptRetailDto | null, user: CurrentUser) {
    const db = this.database(user);
    const unit = await db.v2HardwareUnit.findUnique({where:{id}});
    if (!unit) throw new NotFoundException('资产不存在');
    if (unit.unitPrice !== null) throw new ConflictException('已登记实际采购价，不能采纳估算原值');
    const asOf = shanghaiDate.format(new Date());
    const price = (await marketIndex(db, asOf)).price(unit);
    if (dto && (price.model !== dto.model || price.retail === null || price.retail !== dto.amount))
      throw new ConflictException('全新参考价已变化，请刷新后重新选择');
    const result = await db.v2HardwareUnit.updateMany({where:{id,updatedAt:unit.updatedAt,unitPrice:null},
      data:{updatedBy:user.id,estimatedOriginal:dto ? price.retail : null,estimateEvidence:dto ? {
        asOf,model:price.model,operator:user.id,points:price.points.filter(p=>p.kind==='NEW' && Date.parse(asOf)-Date.parse(p.observedOn)<=freshnessDays*dayMilliseconds)
      } : Prisma.DbNull}});
    if (!result.count) throw new ConflictException('资产已更新，请刷新后重试');
    return result;
  }

  async refreshMarket(user: CurrentUser) {
    this.database(user);
    try { await this.sync(); }
    catch { throw new ServiceUnavailableException('行情同步失败，已保留上次报价，请检查采集服务'); }
    return this.market(user);
  }

  async market(user: CurrentUser, requested?: string): Promise<HardwareMarketReport> {
    const db = this.database(user);
    const today = shanghaiDate.format(new Date());
    const current = monday(today);
    const dates = await db.v2HardwareQuoteSnapshot.findMany({ select: { week: true }, distinct: ['week'], orderBy: { week: 'desc' } });
    const weeks = [...new Set([current, ...dates.map(d => d.week)])];
    const week = requested ?? current;
    if (!weeks.includes(week)) throw new BadRequestException('无效的报价周');
    const asOf = week === current ? today : new Date(Date.parse(week) + 6 * 86400000).toISOString().slice(0,10);
    const [index, units] = await Promise.all([marketIndex(db, asOf), db.v2HardwareUnit.groupBy({
      by: ['type', 'brand', 'model', 'specification','pricingModel'], _count: { _all: true }
    })]);
    const groups = new Map<string, HardwareMarketRow>();
    for (const unit of units) {
      const { key } = identity(unit);
      const old = groups.get(key);
      if (old) {
        old.quantity += unit._count._all;
        if (!old.aliases.includes(unit.model)) old.aliases.push(unit.model);
      } else groups.set(key, { ...index.price(unit), quantity: unit._count._all });
    }
    return { asOf, week, weeks, freshnessDays, sources: index.sources,
      pending: this.marketSources.filter(s => !index.sources.includes(s)),
      rows: [...groups.values()].sort((a,b) => b.quantity - a.quantity || a.model.localeCompare(b.model)) };
  }

  async onModuleDestroy() {
    clearInterval(this.marketTimer);
    await this.running;
    await this.syncing?.catch(() => undefined);
    await this.client?.$disconnect();
  }

  listPartners(user: CurrentUser) {
    return this.database(user).v2HardwarePartner.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }] });
  }

  async savePartner(dto: HardwarePartnerDto, user: CurrentUser, id?: string) {
    const db = this.database(user);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('请填写名称');
    const data = {
      name, role: dto.role, active: dto.active, contact: dto.contact?.trim() || null,
      phone: dto.phone?.trim() || null, website: dto.website?.trim() || null, notes: dto.notes?.trim() || null
    };
    try {
      if (!id) return await db.v2HardwarePartner.create({ data: { ...data, id: 'VND-' + randomUUID().toUpperCase() } });
      return await db.$transaction(async (tx) => {
        const partner = await tx.v2HardwarePartner.update({ where: { id }, data });
        if (dto.role !== 'BOTH') {
          const incompatible = dto.role === 'SUPPLIER' ? { manufacturerId: id } : { supplierId: id };
          if (await tx.v2HardwareUnit.count({ where: incompatible }))
            throw new ConflictException('已有设备使用该角色，请先调整关联');
        }
        return partner;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('该名称已登记，可编辑现有记录');
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')
        throw new NotFoundException('厂商或供应商不存在');
      throw error;
    }
  }

  private async validatePartners(tx: Prisma.TransactionClient, links: HardwarePartnerLinks[]) {
    const ids = [...new Set(links.flatMap(({ manufacturerId, supplierId }) => [manufacturerId, supplierId]).filter((id): id is string => typeof id === 'string'))];
    if (!ids.length) return;
    const partners = await tx.$queryRaw<{ id: string; role: string; active: boolean }[]>`
      SELECT id, role, active FROM v2_hardware_partners WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
    const byId = new Map(partners.map((partner) => [partner.id, partner]));
    for (const link of links) {
      for (const [id, role, label] of [[link.manufacturerId, 'MANUFACTURER', '厂商'], [link.supplierId, 'SUPPLIER', '供应商']] as const) {
        if (id == null) continue;
        const partner = byId.get(id);
        if (!partner?.active || (partner.role !== role && partner.role !== 'BOTH'))
          throw new BadRequestException(`请选择启用的${label}`);
      }
    }
  }

  async list(query: HardwareListDto, user: CurrentUser): Promise<HardwareLibraryResult> {
    const db = this.database(user);
    const asOf = shanghaiDate.format(new Date());
    const search = query.search?.trim();
    const condition: Prisma.V2HardwareUnitWhereInput = search ? {
      OR: [
        { brand: { contains: search } }, { model: { contains: search } }, { pricingModel: { contains: search } },
        { specification: { contains: search } }, { assetCode: { contains: search } }, { serialNumber: { contains: search } },
        { manufacturer: { name: { contains: search } } }, { supplier: { name: { contains: search } } },
        { batch: { batchNumber: { contains: search } } }, { batch: { inventoryLocation: { contains: search } } }
      ]
    } : {};
    const typeCounts = db.v2HardwareUnit.groupBy({
      by: ['type'], where: condition, orderBy: { type: 'asc' }, _count: { _all: true }
    });
    const [groups, rows] = await db.$transaction([
      typeCounts,
      db.v2HardwareUnit.findMany({
        where: { ...condition, type: query.type },
        include: includeBatch,
        orderBy: [{ batch: { purchasedOn: 'desc' } }, { batchId: 'desc' }, { position: 'asc' }],
        skip: (query.page - 1) * pageSize, take: pageSize
      })
    ]);
    const categories = groups.map((group) => ({ type: group.type, count: group._count._all }));
    const total = categories.reduce((sum, group) => sum + (!query.type || group.type === query.type ? group.count : 0), 0);
    const index = await marketIndex(db, asOf);
    return { total, page: query.page, pageSize, asOf, categories, rows: rows.map(row => {
      const { reference, buyback, needsSpec, missing, retail, model, points } = index.price(row);
      return { ...this.view(row, asOf), pricingModel: row.pricingModel, estimatedOriginal: row.estimatedOriginal?.toNumber() ?? null, weeklyMarket: { reference, buyback, needsSpec, missing, retail, model, points } };
    }) };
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
      const model = line.model.trim();
      const serialNumber = line.serialNumber?.trim() || null;
      if (!model) throw new BadRequestException('请填写每项硬件的型号');
      if (line.quantity > 1 && serialNumber)
        throw new BadRequestException('同型号多件录入后，可逐件补填序列号');
      return {
        type: line.type, model, serialNumber, quantity: line.quantity,
        brand: line.brand?.trim() || null, specification: line.specification?.trim() || null,
        notes: line.notes?.trim() || null, unitPrice: line.unitPrice,
        usefulLifeMonths: line.usefulLifeMonths, residualPercent: line.residualPercent,
        ...(line.manufacturerId != null ? { manufacturerId: line.manufacturerId } : {}),
        ...(line.supplierId != null ? { supplierId: line.supplierId } : {})
      };
    });
    const fingerprint = createHash('sha256').update(JSON.stringify([dto.purchasedOn, lines])).digest('hex');
    let position = 0;
    const units = lines.flatMap(({ quantity, ...line }) =>
      Array.from({ length: quantity }, () => {
        position += 1;
        return { ...line, position, assetCode: this.assetNumber(batchNumber, position), updatedBy: user.id };
      })
    );
    try {
      const batch = await db.$transaction(async (tx) => {
        const existing = await tx.v2HardwarePurchaseBatch.findUnique({ where: { batchNumber }, select: { id: true, fingerprint: true } });
        if (existing) {
          if (existing.fingerprint !== fingerprint) throw new ConflictException('采购批次编号已存在，请核对原批次');
          return { id: existing.id, batchNumber, unitCount, replayed: true };
        }
        await this.validatePartners(tx, lines);
        const saved = await tx.v2HardwarePurchaseBatch.create({
          data: {
            batchNumber, purchasedOn, fingerprint, unitCount, createdBy: user.id,
            units: { createMany: { data: units } }
          },
          select: { id: true, batchNumber: true, unitCount: true }
        });
        return { ...saved, replayed: false };
      });
      return { ...batch, assetCodes: units.map((unit) => unit.assetCode) };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const batch = await db.v2HardwarePurchaseBatch.findUnique({
        where: { batchNumber }, select: { id: true, batchNumber: true, unitCount: true, fingerprint: true }
      });
      if (!batch || batch.fingerprint !== fingerprint)
        throw new ConflictException('采购批次编号已存在，请核对原批次');
      return { id: batch.id, batchNumber: batch.batchNumber, unitCount: batch.unitCount, replayed: true,
        assetCodes: units.map((unit) => unit.assetCode) };
    }
  }

  async updateUnit(id: string, dto: UpdateHardwareUnitDto, user: CurrentUser) {
    const db = this.database(user);
    const asOf = shanghaiDate.format(new Date());
    const reference = dto.marketReference;
    if (reference && !reference.source.trim()) throw new BadRequestException('请填写市场参考来源');
    const observedOn = reference ? checkedDate(reference.observedOn, asOf, '参考日期') : null;
    try {
      const unit = await db.$transaction(async (tx) => {
        await this.validatePartners(tx, [dto]);
        return tx.v2HardwareUnit.update({
          where: { id },
          data: {
            manufacturerId: dto.manufacturerId, supplierId: dto.supplierId,
            serialNumber: dto.serialNumber.trim() || null, notes: dto.notes.trim() || null,
            usefulLifeMonths: dto.usefulLifeMonths, residualPercent: dto.residualPercent, updatedBy: user.id,
            ...(reference !== undefined ? {
              referenceAmount: reference?.amount ?? null, referenceKind: reference?.kind ?? null,
              referenceSource: reference?.source.trim() || null, referenceObservedOn: observedOn,
              referenceUrl: reference?.sourceUrl?.trim() || null
            } : {})
          },
          include: includeBatch
        });
      });
      return this.view(unit, asOf);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')
        throw new NotFoundException('硬件记录不存在');
      throw error;
    }
  }

  async findAssignmentUnit(id: string, user: CurrentUser) {
    const unit = await this.database(user).v2HardwareUnit.findUnique({ where: { id }, include: includeBatch });
    if (!unit) throw new NotFoundException('硬件基础配置库中没有这件设备');
    if (unit.batch.inventorySection && nonAssignableSections.includes(unit.batch.inventorySection))
      throw new ConflictException(`这件设备已登记在${unit.batch.inventorySection}，暂不可分配`);
    return this.view(unit, shanghaiDate.format(new Date()));
  }

  async findAssignmentModels(ids: string[], user: CurrentUser) {
    return this.database(user).v2HardwareUnit.findMany({
      where: { id: { in: ids } }, select: { id: true, type: true, brand: true, model: true, specification: true }
    });
  }

  async listAssignmentModels(query: HardwareListDto, user: CurrentUser): Promise<StoreHardwareModelOptions> {
    const search = query.search?.trim();
    const models = await this.database(user).v2HardwareUnit.groupBy({
      by: ['brand', 'model', 'specification'],
      where: {
        ...assignableStock,
        type: query.type,
        ...(search ? { AND: [{ OR: [{ brand: { contains: search } }, { model: { contains: search } }, { specification: { contains: search } }] }] } : {})
      },
      _min: { id: true },
      orderBy: [{ model: 'asc' }, { brand: 'asc' }, { specification: 'asc' }],
      skip: (query.page - 1) * pageSize, take: pageSize + 1
    });
    return {
      rows: models.slice(0, pageSize).map(({ _min, brand, model, specification }) => ({ id: _min.id!, brand, model, specification })),
      hasMore: models.length > pageSize
    };
  }

  async listAssignmentUnits(models: AssignmentModel[], user: CurrentUser) {
    const rows = await this.database(user).v2HardwareUnit.findMany({
      where: { ...assignableStock, AND: [{ OR: models }] },
      select: {
        id: true, type: true, brand: true, model: true, specification: true,
        position: true, assetCode: true, batch: { select: { batchNumber: true } }
      },
      orderBy: [{ batch: { purchasedOn: 'asc' } }, { batchId: 'asc' }, { position: 'asc' }]
    });
    return rows.map(({ batch, position, assetCode, ...unit }) => ({ ...unit, assetNumber: assetCode ?? this.assetNumber(batch.batchNumber, position) }));
  }

  private assetNumber(batchNumber: string, position: number) {
    return `${batchNumber}-${String(position).padStart(3, '0')}`;
  }

  async listStoreInventory(storeId: string) {
    return this.connection().v2HardwareUnit.findMany({
      where: { batch: { inventoryStoreId: storeId, inventorySection: { not: null } }, assetCode: { not: null } },
      select: { id: true, assetCode: true, type: true, brand: true, model: true, batch: { select: { inventorySection: true } } },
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

  private view(unit: Unit, asOf: string): HardwareUnitView {
    const date = new Date(asOf + 'T00:00:00Z');
    const { purchasedOn, batchNumber, inventoryLocation } = unit.batch;
    return {
      id: unit.id, batchNumber, purchasedOn: purchasedOn?.toISOString().slice(0, 10) ?? null, inventoryLocation,
      assetNumber: unit.assetCode ?? this.assetNumber(batchNumber, unit.position),
      type: unit.type, brand: unit.brand, model: unit.model, specification: unit.specification,
      manufacturerId: unit.manufacturerId, supplierId: unit.supplierId,
      manufacturerName: unit.manufacturer?.name ?? null, supplierName: unit.supplier?.name ?? null,
      unitPrice: unit.unitPrice?.toNumber() ?? null, serialNumber: unit.serialNumber, notes: unit.notes,
      usefulLifeMonths: unit.usefulLifeMonths, residualPercent: unit.residualPercent.toNumber(),
      residualEstimate: unit.unitPrice !== null && purchasedOn ? estimateHardwareResidual(unit.unitPrice, purchasedOn, date, unit.usefulLifeMonths, unit.residualPercent) : null,
      marketReference: unit.referenceAmount !== null && unit.referenceKind && unit.referenceSource && unit.referenceObservedOn ? {
        amount: unit.referenceAmount.toNumber(), kind: unit.referenceKind, source: unit.referenceSource,
        ...(unit.referenceUrl ? { sourceUrl: unit.referenceUrl } : {}),
        observedOn: unit.referenceObservedOn.toISOString().slice(0, 10),
        stale: +date - +unit.referenceObservedOn > marketFreshnessDays * dayMilliseconds
      } : null
    };
  }
}
