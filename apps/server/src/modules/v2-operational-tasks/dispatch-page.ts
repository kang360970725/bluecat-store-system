import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';

const select = {
  id: true,
  createdBy: true,
  batchId: true,
  title: true,
  description: true,
  category: true,
  reviewMode: true,
  checklist: true,
  scheduledFor: true,
  schedule: { select: { createdBy: true, batchId: true } }
} as const;
type Entry = Prisma.V2OperationalTaskGetPayload<{ select: typeof select }>;

// Scheduled rows have different per-target batch IDs. Use their original
// template batch plus the actual run slot, never the title alone.
export function dispatchKey(row: Entry) {
  const identity =
    row.schedule && row.scheduledFor
      ? [
          'scheduled',
          row.schedule.createdBy,
          row.schedule.batchId,
          row.scheduledFor,
          row.title,
          row.category,
          row.description,
          row.reviewMode,
          row.checklist
        ]
      : ['manual', row.createdBy, row.batchId];
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}

export async function dispatchPage(
  db: Prisma.TransactionClient,
  where: Prisma.V2OperationalTaskWhereInput,
  page: number,
  size: number
) {
  const seen = new Set<string>();
  const batches = new Map<string, Prisma.V2OperationalTaskWhereInput>();
  let cursor: string | undefined;
  // Fetch keys only until the requested page is full. A batch can straddle
  // several reads, so hydrate it separately under the original store scope.
  for (;;) {
    const rows: Entry[] = await db.v2OperationalTask.findMany({
      where,
      select,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 200,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {})
    });
    for (const row of rows) {
      const key = dispatchKey(row);
      if (seen.has(key)) continue;
      seen.add(key);
      if (seen.size <= (page - 1) * size) continue;
      if (batches.size === size) return { batches, hasNext: true };
      batches.set(
        key,
        row.schedule && row.scheduledFor
          ? {
              schedule: { is: row.schedule },
              scheduledFor: row.scheduledFor,
              title: row.title,
              category: row.category,
              reviewMode: row.reviewMode
            }
          : { createdBy: row.createdBy, batchId: row.batchId }
      );
    }
    if (rows.length < 200) break;
    cursor = rows[rows.length - 1].id;
  }
  return { batches, hasNext: false };
}
