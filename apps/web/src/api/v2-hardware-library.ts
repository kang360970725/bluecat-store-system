import type {
  HardwareLibraryResult, HardwarePartner, HardwarePartnerInput, HardwarePurchaseInput, HardwareType, HardwareUnitUpdate, HardwareUnitView
} from '@bluecat/shared';
import { request } from './http';

const path = '/v2/hardware-library';

export function getHardwareLibrary(filters: { page: number; type?: HardwareType; search?: string }) {
  const query = new URLSearchParams({ page: String(filters.page) });
  if (filters.type) query.set('type', filters.type);
  if (filters.search) query.set('search', filters.search);
  return request<HardwareLibraryResult>(`${path}?${query}`);
}

export const createHardwarePurchase = (body: HardwarePurchaseInput) =>
  request<{ id: string; batchNumber: string; unitCount: number; replayed: boolean; assetCodes?: string[] }>(path + '/purchases', {
    method: 'POST', body: JSON.stringify(body)
  });

export const updateHardwareUnit = (id: string, body: HardwareUnitUpdate) =>
  request<HardwareUnitView>(path + '/units/' + encodeURIComponent(id), {
    method: 'PATCH', body: JSON.stringify(body)
  });

export const getHardwarePartners = () => request<HardwarePartner[]>(path + '/partners');

export const saveHardwarePartner = (input: HardwarePartnerInput, id?: string) =>
  request<HardwarePartner>(path + '/partners' + (id ? '/' + encodeURIComponent(id) : ''), {
    method: id ? 'PATCH' : 'POST', body: JSON.stringify(input)
  });

export function hardwareMarket(week?: string, sync = false) {
  const suffix = sync ? '/sync' : week ? '?week=' + encodeURIComponent(week) : '';
  return request<import('@bluecat/shared').HardwareMarketReport>(path + '/market' + suffix, { method: sync ? 'POST' : 'GET' });
}
