import { createHash } from 'node:crypto';
import type { V2OperationalTaskSchedule as Schedule } from '@prisma/client';

// A previous single-store edit can leave different instructions in one batch.
export function templateKey(s: Schedule) {
  return JSON.stringify([
    s.createdBy,
    s.batchId,
    s.title,
    s.category,
    s.description,
    s.checklist,
    s.referenceImages,
    s.ccRecipients,
    s.reviewMode,
    s.cadence,
    s.firstRunAt,
    s.dueHours
  ]);
}

export function groupVersion(rows: Schedule[]) {
  return createHash('sha256')
    .update(JSON.stringify(rows.map((r) => [r.id, r.updatedAt]).sort()))
    .digest('hex');
}

export function groupSchedules(
  rows: (Schedule & { store: { name: string } })[]
) {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = templateKey(row);
    const members = groups.get(key) ?? [];
    members.push(row);
    groups.set(key, members);
  }
  return Array.from(groups.values(), (members) => {
    const active = members.filter((m) => m.enabled);
    const s = (active.length ? active : members).reduce((a, b) =>
      a.nextRunAt <= b.nextRunAt ? a : b
    );
    return {
      id: s.id,
      updatedAt: s.updatedAt,
      version: groupVersion(members),
      title: s.title,
      category: s.category,
      description: s.description,
      checklist: s.checklist,
      reviewMode: s.reviewMode,
      ccRecipients: s.ccRecipients,
      cadence: s.cadence,
      dueHours: s.dueHours,
      enabled: s.enabled,
      nextRunAt: s.nextRunAt,
      pauseReason: s.pauseReason,
      store: s.store,
      storeId: s.storeId,
      targetKey: s.targetKey,
      targetName: s.targetName,
      storeCount: new Set(members.map((m) => m.storeId)).size,
      targets: members.map(
        ({ storeId, store, targetKey, targetName, enabled, pauseReason }) => ({
          storeId,
          storeName: store.name,
          targetKey,
          targetName,
          enabled,
          pauseReason
        })
      )
    };
  });
}
