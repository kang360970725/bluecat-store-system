import type { Catalog, Post } from '@/api/account-admin';

export function groupPosts(data: Pick<Catalog, 'posts' | 'stores' | 'roles'>) {
  const roles = new Map(data.roles.map((r) => [r.id, r.name]));
  const stores = new Set(data.stores.map((s) => s.id));
  const groups = new Map<string, Map<string, Post>>();
  for (const post of data.posts) {
    if (!stores.has(post.storeId)) continue;
    const key = post.name.trim().normalize('NFC').toLowerCase();
    const byStore = groups.get(key) ?? new Map<string, Post>();
    byStore.set(post.storeId, post);
    groups.set(key, byStore);
  }
  return Array.from(groups, ([key, byStore]) => {
    const posts = [...byStore.values()];
    const ids = new Set(posts.map((p) => p.roleId));
    const commonRole =
      ids.size === 1 && roles.has(posts[0].roleId) ? posts[0].roleId : null;
    const activeStores = new Set(
      posts
        .filter((p) => p.enabled && roles.has(p.roleId))
        .map((p) => p.storeId)
    );
    return {
      key,
      name: posts[0].name,
      byStore,
      activeStores,
      commonRole,
      role: commonRole
        ? roles.get(commonRole)!
        : ids.size > 1
          ? '各店角色不同'
          : '角色不可用'
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

export type PostGroup = ReturnType<typeof groupPosts>[number];
