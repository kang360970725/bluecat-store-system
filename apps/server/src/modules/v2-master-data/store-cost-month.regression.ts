import assert from 'node:assert/strict';
import type { CurrentUser } from '@bluecat/shared';
import { Prisma, V2CostCalculationMethod, V2CostFrequency } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import {
  activeStoreCostWindow,
  currentStoreCostMonth,
  storeCostMonthStart
} from '../../common/store-cost-month';
import { V2MasterDataService } from './v2-master-data.service';

async function run() {
  assert.equal(currentStoreCostMonth(new Date('2026-11-30T15:59:59Z')), '2026-11');
  assert.equal(currentStoreCostMonth(new Date('2026-11-30T16:00:00Z')), '2026-12');
  assert.equal(currentStoreCostMonth(new Date('2026-12-31T16:00:00Z')), '2027-01');

  const november = storeCostMonthStart('2026-11');
  const december = storeCostMonthStart('2026-12');
  const january = storeCostMonthStart('2027-01');
  const recurring = {
    id: 'rent-november', code: 'rent', name: '租金', category: '固定成本',
    storeId: 'store', fixedAmount: 100, effectiveFrom: november, effectiveTo: null,
    method: V2CostCalculationMethod.FIXED, frequency: V2CostFrequency.MONTHLY
  };
  const stopped = {
    ...recurring, id: 'expired', code: 'expired',
    effectiveTo: new Date('2026-11-30T00:00:00Z')
  };
  const corrections = [
    { ...recurring, id: 'rent-correction', costMonth: november, fixedAmount: 90 },
    { ...recurring, id: 'one-off-correction', code: 'one-off', costMonth: november, fixedAmount: 20 }
  ];
  const empty = { findMany: async () => [] };
  const versionWrites: unknown[] = [];
  const prisma = {
    $transaction: async (write: (tx: unknown) => unknown) => write(prisma),
    v2Store: { findFirst: async () => ({ id: 'store' }) },
    v2StoreCostConfig: {
      findUnique: async () => recurring,
      findFirst: async () => recurring,
      findUniqueOrThrow: async () => recurring,
      updateMany: async (write: Prisma.V2StoreCostConfigUpdateManyArgs) => {
        versionWrites.push(write.where, write.data.effectiveTo);
      },
      update: async (write: Prisma.V2StoreCostConfigUpdateArgs) => {
        versionWrites.push(write.data.effectiveTo);
      },
      upsert: async (write: Prisma.V2StoreCostConfigUpsertArgs) => {
        versionWrites.push(write.create.effectiveFrom, write.create.fixedAmount);
      },
      findMany: async ({ where }: { where: ReturnType<typeof activeStoreCostWindow> }) => {
        assert.equal(where.enabled, true);
        assert.equal(where.deletedAt, null);
        const monthStart = where.OR[1].effectiveTo?.gte;
        assert.ok(monthStart);
        return [recurring, stopped].filter((cost) =>
          cost.effectiveFrom < where.effectiveFrom.lt &&
          (!cost.effectiveTo || cost.effectiveTo >= monthStart)
        );
      }
    },
    v2StoreCostCorrection: {
      findMany: async ({ where }: { where: { costMonth: Date } }) =>
        corrections.filter((correction) => +correction.costMonth === +where.costMonth)
    },
    v2StoreInvestment: empty,
    v2StoreAsset: empty,
    v2StoreArea: empty,
    v2StorePosition: empty,
    v2Employment: empty
  };
  const service = new V2MasterDataService(prisma as unknown as PrismaService);
  Object.defineProperty(service, 'currentCostMonthStart', { value: () => december });

  assert.equal(+activeStoreCostWindow(december, january).effectiveFrom.lt, +january);
  const novemberArchive = await service.listStoreArchive('store', '2026-11');
  assert.equal(novemberArchive.costs.find((cost) => cost.code === 'rent')?.fixedAmount, 90);
  assert.equal(novemberArchive.costs.find((cost) => cost.code === 'one-off')?.fixedAmount, 20);

  for (const month of ['2026-12', '2027-01']) {
    const archive = await service.listStoreArchive('store', month);
    assert.deepEqual(archive.costs.map(({ id, fixedAmount, corrected }) => (
      { id, fixedAmount, corrected }
    )), [{ id: 'rent-november', fixedAmount: 100, corrected: false }]);
  }
  assert.throws(() => service.listStoreArchive('store', '2026-13'), /成本月份无效/);

  const operator = { id: 'operator' } as CurrentUser;
  const novemberEnd = new Date('2026-11-30T00:00:00Z');
  await service.updateStoreCost(recurring.id, { fixedAmount: 110 }, operator);
  assert.deepEqual(versionWrites.splice(0), [novemberEnd, december, 110]);

  await service.deleteStoreCost(recurring.id, operator);
  assert.deepEqual(versionWrites, [{
    storeId: 'store',
    code: 'rent',
    ...activeStoreCostWindow(december, december)
  }, novemberEnd]);
  console.log('Store cost rollover and historical correction regression checks passed');
}

void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
