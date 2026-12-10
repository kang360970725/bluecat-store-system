/* Import a reviewed, normalized inventory manifest. Reads only unless --apply is passed. */
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');

const serverRequire = createRequire(resolve(__dirname, '../apps/server/package.json'));
const { PrismaClient } = serverRequire('@prisma/client');
const { PrismaClient: HardwareClient, V2HardwareType } = serverRequire('@bluecat/hardware-prisma');

const operator = 'inventory:workbook';
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function required(condition, message) {
  if (!condition) throw new Error(message);
}

function readManifest(path) {
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  required(manifest.version === 1 && /^\d{4}-\d{2}-\d{2}$/.test(manifest.inventoryDate) &&
    /^[a-f0-9]{64}$/.test(manifest.sourceHash) && Array.isArray(manifest.stores) && manifest.stores.length,
  'Invalid inventory manifest');
  const locations = new Set();
  for (const store of manifest.stores) {
    required(typeof store.id === 'string' && typeof store.external === 'string' &&
      /^AQXH-\d+$/i.test(store.external) && !locations.has(store.id) && typeof store.name === 'string' &&
      store.name.length <= 160 && Array.isArray(store.assets), 'Invalid store or repeated location');
    locations.add(store.id);
    const keys = new Set();
    for (const row of store.assets) {
      required(/^R\d+C\d+$/.test(row.key) && !keys.has(row.key) &&
        Object.hasOwn(V2HardwareType, row.type) && typeof row.model === 'string' && row.model.trim() && row.model.length <= 120 &&
        (row.specification === null || (typeof row.specification === 'string' && row.specification.length <= 200)) &&
        Number.isInteger(row.quantity) && row.quantity > 0 && row.quantity <= 1000 && typeof row.notes === 'string' && row.notes.length <= 400 &&
        ((typeof row.machine === 'string' && /^[A-Z0-9_-]{1,80}$/.test(row.machine) && row.section === null && row.quantity === 1) ||
         (row.machine === null && typeof row.section === 'string' && row.section.trim() && row.section.length <= 80)),
      `Invalid inventory row ${store.external} ${row.key}`);
      keys.add(row.key);
    }
  }
  return manifest;
}

function planStore(manifest, store) {
  const prefix = 'INV-' + manifest.inventoryDate.replaceAll('-', '') + '-' + store.external.toUpperCase();
  const groups = new Map();
  for (const row of store.assets) {
    const entries = groups.get(row.section) ?? [];
    entries.push(row);
    groups.set(row.section, entries);
  }
  const batches = [...groups].map(([section, rows]) => {
    const batchNumber = prefix + (section === null ? '-SEATS' : '-' + hash(section).slice(0, 12).toUpperCase());
    let position = 0;
    const units = rows.flatMap((row) => Array.from({ length: row.quantity }, (_, index) => ({
      machine: row.machine,
      data: {
        position: ++position, assetCode: `${prefix}-${row.key}-${String(index + 1).padStart(3, '0')}`,
        type: row.type, model: row.model, specification: row.specification,
        unitPrice: null, usefulLifeMonths: 36, residualPercent: 10,
        notes: row.notes, updatedBy: operator
      }
    })));
    return { batchNumber, section, units, fingerprint: hash([manifest.sourceHash, store.id, section, rows]) };
  });
  return { ...store, batches };
}

async function checkBatches(hardware, plan) {
  const loaded = await hardware.v2HardwarePurchaseBatch.findMany({
    where: { batchNumber: { in: plan.batches.map((b) => b.batchNumber) } },
    select: { batchNumber: true, fingerprint: true, units: { select: { id: true, assetCode: true } } }
  });
  const byBatch = new Map(loaded.map((batch) => [batch.batchNumber, batch]));
  for (const batch of plan.batches) {
    const existing = byBatch.get(batch.batchNumber);
    required(!existing || existing.fingerprint === batch.fingerprint &&
      existing.units.length === batch.units.length &&
      new Set(existing.units.map((unit) => unit.assetCode)).size === batch.units.length &&
      batch.units.every(({ data }) => existing.units.some((unit) => unit.assetCode === data.assetCode)),
    `Conflicting inventory batch ${batch.batchNumber}`);
  }
  return byBatch;
}

async function checkStore(db, plan) {
  const connection = await db.v2DataSourceConnection.findUnique({ where: { storeId: plan.id }, include: { store: true } });
  required(connection && connection.sourceSystem === 'X_MANAGER' &&
      connection.externalStoreId.toUpperCase() === plan.external.toUpperCase() &&
      !connection.store.deletedAt && connection.store.status !== 'CLOSED', `Store mapping changed: ${plan.external}`);
  await checkSeatAssignments(db, plan);
}

async function checkSeatAssignments(db, plan) {
  const seats = plan.batches.flatMap(({ units }) => units.filter(({ machine }) => machine));
  const slots = new Map(seats.map(({ machine, data }) => [JSON.stringify([machine, data.type]), data.assetCode]));
  required(slots.size === seats.length, `Duplicate source seat slot: ${plan.external}`);
  const existing = await db.v2StoreMachineHardware.findMany({
    where: { storeId: plan.id },
    select: { machineNumber: true, hardwareType: true, hardwareNumber: true }
  });
  for (const link of existing) {
    const assetCode = slots.get(JSON.stringify([link.machineNumber, link.hardwareType]));
    required(!assetCode || assetCode === link.hardwareNumber, `Occupied seat slot: ${plan.external} ${link.machineNumber} ${link.hardwareType}`);
  }
}

async function applyStore(db, hw, plan) {
  const batches = await checkBatches(hw, plan);
  const links = [];
  for (const batch of plan.batches) {
    const saved = batches.get(batch.batchNumber) ?? await hw.v2HardwarePurchaseBatch.create({
      data: {
        batchNumber: batch.batchNumber, purchasedOn: null, inventoryLocation: plan.name,
        inventoryStoreId: plan.id, inventorySection: batch.section,
        fingerprint: batch.fingerprint, unitCount: batch.units.length, createdBy: operator,
        units: { createMany: { data: batch.units.map(({ data }) => data) } }
      },
      select: { units: { select: { id: true, assetCode: true } } }
    });
    const ids = new Map(saved.units.map((unit) => [unit.assetCode, unit.id]));
    for (const { machine, data } of batch.units) {
      if (!machine) continue;
      required(ids.has(data.assetCode), 'Unknown unit after inventory write');
      links.push({ storeId: plan.id, machineNumber: machine, hardwareUnitId: ids.get(data.assetCode),
        hardwareType: data.type, hardwareNumber: data.assetCode, hardwareLabel: data.model, assignedBy: operator });
    }
  }
  await db.$transaction(async (tx) => {
    const stores = await tx.$queryRaw`SELECT id FROM v2_stores WHERE id = ${plan.id}
      AND deleted_at IS NULL AND status <> 'CLOSED' FOR UPDATE`;
    required(stores.length === 1, `Inactive store: ${plan.external}`);
    await checkSeatAssignments(tx, plan);
    if (!links.length) return;
    const existing = await tx.v2StoreMachineHardware.findMany({
      where: { hardwareUnitId: { in: links.map((link) => link.hardwareUnitId) } },
      select: { storeId: true, machineNumber: true, hardwareUnitId: true, hardwareNumber: true }
    });
    const byUnit = new Map(existing.map((link) => [link.hardwareUnitId, link]));
    const pending = links.filter((link) => {
      const prior = byUnit.get(link.hardwareUnitId);
      required(!prior || prior.storeId === link.storeId && prior.machineNumber === link.machineNumber &&
        prior.hardwareNumber === link.hardwareNumber, `Existing conflicting assignment: ${link.hardwareNumber}`);
      return !prior;
    });
    if (pending.length) await tx.v2StoreMachineHardware.createMany({ data: pending });
  }, { timeout: 20_000 });
  return links.length;
}

async function main() {
  const [path, mode] = process.argv.slice(2);
  required(path && (mode === undefined || mode === '--apply'), 'Usage: node --env-file=.env scripts/import-hardware-inventory.cjs manifest.json [--apply]');
  const manifest = readManifest(path);
  const plans = manifest.stores.map((store) => planStore(manifest, store));
  const hardware = process.env.HARDWARE_DATABASE_URL;
  const store = process.env.DATABASE_URL;
  required(hardware && store && new URL(hardware).pathname.toLowerCase() !== new URL(store).pathname.toLowerCase(),
    'Configure independent Store and hardware database URLs');
  const db = new PrismaClient({ datasourceUrl: store });
  const hw = new HardwareClient({ datasourceUrl: hardware });
  try {
    for (const plan of plans) {
      await checkStore(db, plan);
      await checkBatches(hw, plan);
    }
    for (const plan of plans) {
      const physical = plan.batches.reduce((sum, batch) => sum + batch.units.length, 0);
      const linked = mode === '--apply' ? await applyStore(db, hw, plan) :
        plan.batches.flatMap((batch) => batch.units).filter(({ machine }) => machine).length;
      console.log(`${plan.external} ${physical} hardware units, ${linked} machine associations`);
    }
    console.log(`Inventory ${mode === '--apply' ? 'applied' : 'validated without writes'} across ${plans.length} stores`);
  } finally {
    await Promise.all([db.$disconnect(), hw.$disconnect()]);
  }
}

main().catch((error) => {
  console.error(error.code ? `Inventory database operation failed (${error.code})` : error.message);
  process.exitCode = 1;
});
