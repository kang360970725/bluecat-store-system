import { request } from './http';

type Named = { id: string; name: string };
type Employee = Named & { employeeNo: string };
export type Account = {
  id: string;
  displayName: string;
  username: string;
  employee: (Employee & { status: string }) | null;
  status: 'ACTIVE' | 'DISABLED' | 'LOCKED';
  updatedAt: string;
  lastLoginAt: string | null;
  usesStorePosts: boolean;
  mustChangePassword: boolean;
  roles: { role: { code: string; name: string } }[];
  postBindings: { postId: string }[];
};
export type Post = Named & {
  storeId: string;
  roleId: string;
  updatedAt: string;
  enabled: boolean;
  _count: { accounts: number };
};
export type Catalog = {
  accounts: Account[];
  posts: Post[];
  employees: (Employee & { phone: string | null })[];
  stores: Named[];
  roles: (Named & { actions: string[] })[];
};

const base = '/v2/master-data/account-admin';
export const getCatalog = () => request<Catalog>(base);
export const saveEntry = (
  kind: 'accounts' | 'posts',
  body: Record<string, unknown>,
  id?: string
) =>
  request<{ id: string }>(
    base + '/' + kind + (id ? '/' + encodeURIComponent(id) : ''),
    {
      method: id ? 'PATCH' : 'POST',
      body: JSON.stringify(body)
    }
  );

export type AllStoresResult = {
  name: string;
  created: Named[];
  skipped: Named[];
};

export const createPostsForAllStores = (
  post: Pick<Post, 'name' | 'roleId' | 'enabled'>
) =>
  request<AllStoresResult>(base + '/posts/all-stores', {
    method: 'POST',
    body: JSON.stringify(post)
  });
