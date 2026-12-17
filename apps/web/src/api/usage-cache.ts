import { useAuthStore } from '@/stores/auth';
import { request } from './http';

// Keep reports only in memory for this signed-in session. Full URLs include
// store, dates and time window. Never cache a failed or incomplete ranking.
type Entry = { expires: number; result: Promise<unknown> };
const reports = new Map<string, Entry>();
let session: ReturnType<typeof useAuthStore>['user'] = null;
let scope = '';
export function clearUsageReports() {
  reports.clear();
  session = null;
  scope = '';
}

export function usageRequest<T>(
  path: string,
  reusable: (data: T) => boolean = () => true
): Promise<T> {
  const { user, accessToken } = useAuthStore();
  const current = JSON.stringify([
    user?.id,
    user?.roles,
    user?.permissions,
    user?.accessibleStoreIds
  ]);
  if (session !== user || scope !== current || !accessToken) {
    clearUsageReports();
    session = user;
    scope = current;
  }
  if (!user || !accessToken) return request<T>(path);
  const hit = reports.get(path);
  reports.delete(path);
  if (hit && hit.expires > Date.now()) {
    reports.set(path, hit);
    return hit.result as Promise<T>;
  }
  if (reports.size >= 32) reports.delete(reports.keys().next().value!);
  const entry: Entry = { expires: Infinity, result: request<T>(path) };
  reports.set(path, entry);
  function discard() {
    if (reports.get(path) === entry) reports.delete(path);
  }
  const result = entry.result as Promise<T>;
  void result.then((data) => {
    if (!reusable(data)) discard();
    else entry.expires = Date.now() + 5 * 60_000;
  }, discard);
  return result;
}
