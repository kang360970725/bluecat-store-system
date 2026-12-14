import type { HardwareType, StoreAreaHardwareResult, StoreHardwareModelOptions, StoreMachineLayout, StoreMachineHardwareLink } from '@bluecat/shared';
import { request } from './http';

const path = (storeId: string) => '/v2/master-data/stores/' + encodeURIComponent(storeId) + '/machine-layout';

export const getStoreMachineLayout = (storeId: string) => request<StoreMachineLayout>(path(storeId));
export const syncStoreMachineLayout = (storeId: string) =>
  request<StoreMachineLayout>(path(storeId) + '/sync', { method: 'POST' });
export const assignStoreMachineHardware = (storeId: string, machineNumber: string, hardwareUnitId: string, replaceLinkId?: string) =>
  request<StoreMachineHardwareLink>(path(storeId) + '/hardware', {
    method: 'POST', body: JSON.stringify({ machineNumber, hardwareUnitId, replaceLinkId })
  });
export const removeStoreMachineHardware = (storeId: string, linkId: string) =>
  request<{ removed: boolean }>(path(storeId) + '/hardware/' + encodeURIComponent(linkId), { method: 'DELETE' });

export const applyStoreAreaHardware = (storeId: string, areaId: string, hardwareUnitId: string, replaceExisting: boolean) =>
  request<StoreAreaHardwareResult>(path(storeId) + '/areas/' + encodeURIComponent(areaId) + '/hardware', {
    method: 'POST', body: JSON.stringify({ hardwareUnitId, replaceExisting })
  });

export function getStoreHardwareModels(storeId: string, type: HardwareType, page: number, search: string) {
  const query = new URLSearchParams({ type, page: String(page) });
  if (search) query.set('search', search);
  return request<StoreHardwareModelOptions>(path(storeId) + '/hardware-models?' + query);
}
