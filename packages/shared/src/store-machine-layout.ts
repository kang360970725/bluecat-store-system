import type { HardwareType } from './hardware';

export type StoreMachineRate = {
  kind: 'HOURLY' | 'PACKAGE';
  name: string;
  memberType: string;
  period: string;
  amount: number;
};

export type StoreMachineArea = {
  areaId: string;
  name: string;
  machines: string[];
  isRoom?: boolean | null;
  roomRates?: StoreMachineRate[] | null;
  rates: StoreMachineRate[] | null;
  ratesCapturedAt: string | null;
};

export type StoreMachineHardwareLink = {
  id: string;
  machineNumber: string;
  hardwareUnitId: string;
  hardwareType: HardwareType;
  hardwareLabel: string;
  hardwareNumber: string;
};

export type StoreAreaHardwareResult = {
  links: StoreMachineHardwareLink[];
  removedLinkIds?: string[];
  machineCount: number;
};

export type StoreHardwareModelOptions = {
  rows: { id: string; brand: string | null; model: string; specification: string | null }[];
  hasMore: boolean;
};

export type StoreMachineLayout = {
  sourceStatus: 'AVAILABLE' | 'UNMAPPED' | 'UNAVAILABLE' | 'EMPTY';
  capturedAt: string | null;
  areas: StoreMachineArea[];
  links: StoreMachineHardwareLink[];
  assetCodes?: Record<string, string>;
  inventoryAssets?: { section: string; code: string; type: HardwareType; label: string }[];
  inventoryAvailable?: boolean;
};
