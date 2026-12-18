import type { Prisma } from '@prisma/client';

// Global administration, pay batches and all-store grants have no store
// boundary. Only grant actions supported by store-scoped handlers here.
export const storePermissionCodes = new Set([
  'store:view',
  'store:update',
  'employee:view',
  'employee:create',
  'employee:update',
  'attendance:view',
  'attendance:review',
  'attendance:export',
  'operational-task:manage',
  'operational-task:report',
  'operational-task:export',
  'schedule:view',
  'schedule:update',
  'performance:view',
  'performance:update',
  'scoring:view',
  'scoring:update'
]);

export const postBindings = {
  where: {
    post: {
      enabled: true,
      store: { deletedAt: null, status: { not: 'CLOSED' } },
      role: { enabled: true, deletedAt: null, code: { not: 'super_admin' } }
    }
  },
  select: {
    post: {
      select: {
        store: { select: { id: true, name: true, organizationId: true } },
        role: {
          select: {
            code: true,
            permissions: { select: { permission: { select: { code: true } } } }
          }
        }
      }
    }
  },
  orderBy: { postId: 'asc' }
} satisfies Prisma.V2Account$postBindingsArgs;

type Binding = Prisma.V2AccountGetPayload<{
  select: { postBindings: typeof postBindings };
}>['postBindings'][number];

export function storeGrants(bindings: Binding[]) {
  const byStore = new Map<
    string,
    {
      id: string;
      name: string;
      organizationId: string;
      roles: string[];
      permissions: string[];
    }
  >();
  for (const {
    post: { store, role }
  } of bindings) {
    if (role.code === 'super_admin') continue;
    const entry = byStore.get(store.id) ?? {
      ...store,
      roles: [],
      permissions: []
    };
    entry.roles = [...new Set([...entry.roles, role.code])];
    entry.permissions = [
      ...new Set([
        ...entry.permissions,
        ...role.permissions
          .map((p) => p.permission.code)
          .filter((code) => storePermissionCodes.has(code))
      ])
    ];
    byStore.set(store.id, entry);
  }
  return [...byStore.values()];
}

// Keep the active permission set paired with its store, including for APIs
// that only inspect accessibleStoreIds or accept no explicit store parameter.
export function postSession(
  grants: ReturnType<typeof storeGrants>,
  requested?: string | null,
  locked = false
) {
  const current = grants.find((g) => g.id === requested) ?? grants[0];
  return {
    storeId: current?.id ?? null,
    orgId: current?.organizationId ?? null,
    positionId: null,
    accessibleStoreIds: current && !locked ? [current.id] : [],
    switchableStores: locked
      ? []
      : grants.map(({ id, name }) => ({ id, name })),
    roles: locked ? [] : (current?.roles ?? []),
    permissions: locked ? [] : (current?.permissions ?? [])
  };
}
