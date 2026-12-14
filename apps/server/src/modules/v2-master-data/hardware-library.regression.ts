import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@bluecat/hardware-prisma';
import type { CurrentUser } from '@bluecat/shared';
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
  const admin = { id: 'fixture', roles: ['super_admin'] } as CurrentUser;
  const noDatabase = new HardwareLibraryService(new ConfigService({ HARDWARE_DATABASE_URL: '' }));
  await assert.rejects(noDatabase.list({ page: 1 }, admin), /尚未配置/);
  await assert.rejects(noDatabase.list({ page: 1 }, { ...admin, roles: [] }), /仅超级管理员/);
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
