import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@bluecat/hardware-prisma';
import type { CurrentUser } from '@bluecat/shared';
import { identity, monday, marketIndex, validateMarketFeed } from './hardware-market';
import { estimateHardwareResidual, HardwareLibraryService } from './hardware-library.service';

const date = (value: string) => new Date(value + 'T00:00:00Z');
const price = new Prisma.Decimal(1000);
const floor = new Prisma.Decimal(10);
const purchased = date('2025-01-31');
assert.equal(estimateHardwareResidual(price, purchased, date('2025-01-30'), 1, floor), 1000);
assert.equal(estimateHardwareResidual(price, purchased, date('2025-02-14'), 1, floor), 550);
assert.equal(estimateHardwareResidual(price, purchased, date('2025-02-28'), 1, floor), 100);
assert.equal(estimateHardwareResidual(price, purchased, date('2035-02-28'), 1, floor), 100);

async function run() {
  assert.equal(monday('2026-12-20'), '2026-12-14');
  assert.equal(monday('2026-12-21'), '2026-12-21');
  const gpu = (model: string) => identity({ type: 'GPU', model });
  assert.equal(gpu('RTX-5060').key, gpu('GeForce RTX 5060 8GB').key);
  assert.equal(gpu('5060 Ti').needsSpec, true);
  assert.notEqual(gpu('5060 Ti 8GB').key, gpu('RTX5060TI/16G').key);
  assert.notEqual(gpu('RTX4070S').key, gpu('4070').key);
  assert.equal(identity({type:'CPU',model:'i5-13400F'}).key, identity({type:'CPU',model:'13400f'}).key);
  assert.throws(() => validateMarketFeed({contractVersion:'0',sources:[],rows:[]},'2026-12-17'));
  const quote = (kind:string, amount:number) => ({type:'GPU', model:'RTX 5060', observedOn:'2026-12-14', kind, amount});
  const snapshot = (source:string, revision:string, ...rows: ReturnType<typeof quote>[]) =>
    ({ week:'2026-12-14', source, revision, payload:{source,rows} });
  const fixture = { v2HardwareQuoteSnapshot: { findMany: async () => [
    snapshot('a','2026-12-17',quote('REFERENCE',1200),quote('NEW',2250)),
    snapshot('b','2026-12-17',quote('BUYBACK',800)),
    snapshot('c','2026-12-17',quote('REFERENCE',1100)),
    snapshot('a','2026-12-16',quote('REFERENCE',300),quote('NEW',1900))
  ] } } as unknown as Parameters<typeof marketIndex>[0];
  const price = (await marketIndex(fixture, '2026-12-17')).price({type:'GPU',model:'5060'});
  assert.equal(price.reference, 1150);
  assert.equal(price.buyback, 800);
  assert.equal(price.retail, 2250);
  assert.equal(identity({type:'GPU',model:'5060ti',pricingModel:'RTX 5060 TI 16GB'}).key,gpu('RTX5060TI/16G').key);
  assert.ok(identity({type:'POWER_SUPPLY',model:'850W'}).missing);
  assert.ok(identity({type:'COOLER',model:'水冷'}).missing);
  assert.equal((await marketIndex(fixture, '2027-04-01')).price({type:'GPU',model:'5060'}).reference, null);
  const admin = { id: 'fixture', roles: ['super_admin'] } as CurrentUser;
  const noDatabase = new HardwareLibraryService(new ConfigService({ HARDWARE_DATABASE_URL: '' }));
  await assert.rejects(noDatabase.list({ page: 1 }, admin), /尚未配置/);
  await assert.rejects(noDatabase.list({ page: 1 }, { ...admin, roles: [] }), /仅超级管理员/);
  assert.throws(()=>noDatabase.startRun({}, {...admin,roles:[]}), /仅超级管理员/);
  await assert.rejects(noDatabase.adoptRetail('fixture',null,{...admin,roles:[]}), /仅超级管理员/);
  const sameDatabase = new HardwareLibraryService(new ConfigService({
    HARDWARE_DATABASE_URL: 'mysql://localhost/STORE_FIXTURE',
    DATABASE_URL: 'mysql://127.0.0.1/store_fixture'
  }));
  await assert.rejects(sameDatabase.list({ page: 1 }, admin), /独立的 MySQL 数据库/);
  console.log('Hardware valuation and independent database access checks passed');
}

void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
