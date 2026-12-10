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
  machineCount: number;
};

export type StoreMachineLayout = {
  sourceStatus: 'AVAILABLE' | 'UNMAPPED' | 'UNAVAILABLE' | 'EMPTY';
  capturedAt: string | null;
  areas: StoreMachineArea[];
  links: StoreMachineHardwareLink[];
};
