import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import type { CurrentUser } from '@bluecat/shared';
import { HardwareLibraryService } from './hardware-library.service';

async function run() {
  const admin = { id: 'fixture', roles: ['super_admin'] } as CurrentUser;
  const noDatabase = new HardwareLibraryService(new ConfigService({ HARDWARE_DATABASE_URL: '' }));
  await assert.rejects(noDatabase.list({ page: 1 }, admin), /尚未配置/);
  await assert.rejects(noDatabase.list({ page: 1 }, { ...admin, roles: [] }), /仅超级管理员/);
  await assert.rejects(noDatabase.catalog({ ...admin, roles: [] }), /仅超级管理员/);
  await assert.rejects(noDatabase.groups({ page: 1 }, { ...admin, roles: [] }), /仅超级管理员/);
  const sameDatabase = new HardwareLibraryService(
    new ConfigService({
      HARDWARE_DATABASE_URL: 'mysql://localhost/STORE_FIXTURE',
      DATABASE_URL: 'mysql://127.0.0.1/store_fixture'
    })
  );
  await assert.rejects(sameDatabase.list({ page: 1 }, admin), /独立的 MySQL 数据库/);
  const service = new HardwareLibraryService(new ConfigService());
  const source = { catalogId: null, type: 'GPU', brand: null, model: '示例', specification: null };
  const writes: Record<string, unknown>[] = [];
  const tx = {
    v2HardwareCatalog: {
      findUnique: async () => ({
        id: 'model',
        brand: '示例品牌',
        model: '示例型号',
        specification: '',
        category: { type: 'GPU' }
      })
    },
    v2HardwareUnit: {
      groupBy: async () => [{ ...source, _min: { id: 'first' }, _count: { _all: 2 } }],
      updateMany: async ({ data }: { data: Record<string, unknown> }) => writes.push(data)
    }
  };
  Object.assign(service, { client: { $transaction: (callback: (client: typeof tx) => unknown) => callback(tx) } });
  const dto = { page: 1, catalogId: 'model', ids: ['1', '2'], count: 2 };
  await assert.rejects(service.bind({ ...dto, count: 3 }, admin), /范围已变化/);
  await assert.rejects(service.bind({ ...dto, ids: [] }, admin), /请选择资产/);
  assert.equal(writes.length, 0);
  assert.deepEqual(await service.bind(dto, admin), { count: 2 });
  assert.deepEqual(writes[0], {
    catalogId: 'model',
    brand: '示例品牌',
    model: '示例型号',
    specification: null,
    originalDescription: source,
    updatedBy: admin.id
  });
  const across = { page: 1, catalogId: 'model', groups: ['first', 'last'], count: 1002 };
  await assert.rejects(service.bind(across, admin), /分组已变化/);
  tx.v2HardwareUnit.groupBy = async () =>
    ['first', 'other', 'last'].map((id, i) => ({
      ...source,
      model: id,
      _min: { id },
      _count: { _all: i === 0 ? 1000 : 2 }
    }));
  await assert.rejects(service.bind({ ...across, count: 1001 }, admin), /范围已变化/);
  assert.deepEqual(await service.bind(across, admin), { count: 1002 });
  assert.deepEqual(
    writes.slice(1).map((w) => (w.originalDescription as typeof source).model),
    ['first', 'last']
  );
  tx.v2HardwareUnit.groupBy = async () => [{ ...source, _min: { id: 'first' }, _count: { _all: 2 } }];
  source.type = 'CPU';
  await assert.rejects(service.bind(dto, admin), /相同机位类型/);
  assert.equal(writes.length, 3);
  console.log('Hardware catalog binding, original descriptions and independent database access checks passed');
}

void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
