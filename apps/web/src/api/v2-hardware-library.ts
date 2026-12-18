import type {
  HardwareLibraryResult,
  HardwareCategory,
  CatalogItem,
  CatalogInput,
  HardwareGroup,
  HardwarePurchaseInput,
  HardwareType,
  HardwareUnitUpdate,
  HardwareUnitView
} from '@bluecat/shared';
import { request } from './http';

const path = '/v2/hardware-library';

export function getHardwareLibrary(filters: { page: number; type?: HardwareType; search?: string; group?: string }) {
  const query = new URLSearchParams({ page: String(filters.page) });
  if (filters.group) query.set('group', filters.group);
  if (filters.type) query.set('type', filters.type);
  if (filters.search) query.set('search', filters.search);
  return request<HardwareLibraryResult>(`${path}?${query}`);
}

export const createHardwarePurchase = (body: HardwarePurchaseInput) =>
  request<{ id: string; batchNumber: string; unitCount: number; replayed: boolean; assetCodes?: string[] }>(
    path + '/purchases',
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );

export const updateHardwareUnit = (id: string, body: HardwareUnitUpdate) =>
  request<HardwareUnitView>(path + '/units/' + encodeURIComponent(id), {
    method: 'PATCH',
    body: JSON.stringify(body)
  });

export const getCatalog = () => request<{ categories: HardwareCategory[]; models: CatalogItem[] }>(path + '/catalog');
export const saveCatalog = (
  body: CatalogInput & { scope?: { group: string; count: number; search: string } },
  id?: string
) =>
  request<{ id: string }>(path + '/catalog' + (id ? '/' + encodeURIComponent(id) : ''), {
    method: id ? 'PATCH' : 'POST',
    body: JSON.stringify(body)
  });
export const getGroups = (search: string) =>
  request<HardwareGroup[]>(path + '/groups?search=' + encodeURIComponent(search));
export const bindUnits = (body: {
  catalogId: string;
  count: number;
  ids?: string[];
  groups?: string[];
  group?: string;
  search?: string;
}) => request<{ count: number }>(path + '/bind', { method: 'PATCH', body: JSON.stringify(body) });

export function catalogOptions(items: CatalogItem[]) {
  return items.map((item) => ({
    value: item.id,
    label: [item.category, item.brand, item.model, item.specification].filter(Boolean).join(' · ')
  }));
}
