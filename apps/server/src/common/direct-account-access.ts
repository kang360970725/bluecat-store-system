import { postBindings, storeGrants } from './store-post-access';
import type { Prisma, V2DataScopeType } from '@prisma/client';

export function resolveAccountStoreIds(account: {
  employeeId: string | null;
  dataScope: V2DataScopeType;
  storeScopes: { storeId: string }[];
  employee?: {
    employments: { storeId: string }[];
    organizationEmployments: { costStoreId: string | null }[];
  } | null;
}, roles: string[]): string[] | null {
  if (roles.includes('super_admin') || (!account.employeeId && account.dataScope === 'ALL_STORES'))
    return null;
  if (account.dataScope === 'ASSIGNED_STORES')
    return [...new Set(account.storeScopes.map(({ storeId }) => storeId))];
  return [...new Set([
    ...(account.employee?.employments.map(({ storeId }) => storeId) ?? []),
    ...(account.employee?.organizationEmployments.flatMap(({ costStoreId }) =>
      costStoreId ? [costStoreId] : []
    ) ?? [])
  ])];
}

export async function readDirectAccountAccess(
  db: Prisma.TransactionClient,
  id: string
) {
  const today = new Date(new Date(Date.now() + 28_800_000).toISOString().slice(0, 10));
  const current = { deletedAt: null, endedOn: null, startedOn: { lte: today } };
  const account = await db.v2Account.findFirst({
    where: { id },
    select: {
      username: true,
      displayName: true,
      sessionVersion: true,
      usesStorePosts: true,
      postBindings,
      usesAccountRoles: true,
      status: true,
      deletedAt: true,
      employeeId: true,
      mustChangePassword: true,
      dataScope: true,
      storeScopes: { select: { storeId: true } },
      roles: {
        where: { role: { enabled: true, deletedAt: null } },
        select: {
          role: {
            select: {
              code: true,
              permissions: { select: { permission: { select: { code: true } } } }
            }
          }
        }
      },
      employee: {
        select: {
          phone: true,
          status: true,
          deletedAt: true,
          employments: { where: current, select: { storeId: true } },
          organizationEmployments: { where: current, select: { costStoreId: true } }
        }
      }
    }
  });
  if (!account) return null;
  if (
    account.status !== 'ACTIVE' ||
    account.deletedAt ||
    (account.employeeId &&
      (!account.employee || account.employee.deletedAt || account.employee.status !== 'ACTIVE'))
  ) return { active: false } as const;

  const identity = { grants: undefined, sessionVersion: account.sessionVersion ?? 0, nickname: account.displayName };
  if (account.usesStorePosts) {
    const grants = storeGrants(account.postBindings);
    return {
      ...identity, active: true, username: account.username, employeeId: account.employeeId,
      mustChangePassword: account.mustChangePassword, grants,
      storeIds: grants.map(g => g.id), roles: [] as string[], permissions: [] as string[]
    } as const;
  }
  const roles = account.roles.map(({ role }) => role.code);
  const storeIds = resolveAccountStoreIds(account, roles);
  if (!account.usesAccountRoles)
    return { ...identity, active: true, inherited: true, username: account.username, storeIds } as const;

  const permissions = [
    ...new Set(account.roles.flatMap(({ role }) =>
      role.permissions.map(({ permission }) => permission.code)
    ))
  ];
  return {
    ...identity, active: true,
    username: account.username,
    employeeId: account.employeeId,
    mustChangePassword: account.mustChangePassword,
    roles,
    permissions,
    storeIds
  } as const;
}
