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

export const runMarket = (type?: HardwareType) =>
  request<import('@bluecat/shared').MarketProgress>(path+'/market/run',{method:'POST',body:JSON.stringify({type})});
export const marketProgress = () =>
  request<{job:import('@bluecat/shared').MarketProgress|null}>(path+'/market/progress');
export const pricingUnits = (type:HardwareType,model:string) =>
  request<import('@bluecat/shared').PricingUnit[]>(path+'/market/units?'+new URLSearchParams({type,model}));
export const savePricing = (type:HardwareType,model:string,ids:string[],pricingModel:string) =>
  request<{count:number}>(path+'/market/units',{method:'PATCH',body:JSON.stringify({type,model,ids,pricingModel})});
export const adoptRetail = (id:string, body?:{amount:number;model:string}) =>
  request<{count:number}>(path+'/units/'+encodeURIComponent(id)+'/estimate'+(body?'':'/undo'),{method:'POST',body:JSON.stringify(body??{})});
