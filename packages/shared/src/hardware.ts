export const HARDWARE_TYPES = {
  MONITOR: '显示器',
  CPU: 'CPU',
  GPU: '显卡',
  MEMORY: '内存',
  MOTHERBOARD: '主板',
  POWER_SUPPLY: '电源',
  COOLER: '散热器',
  CLOUD_PC: '云电脑',
  MONITOR_ARM: '机械臂',
  STORAGE: '硬盘',
  CASE: '机箱',
  OTHER: '其他'
} as const;

export type HardwareType = keyof typeof HARDWARE_TYPES;
export const HARDWARE_TYPE_KEYS = Object.keys(HARDWARE_TYPES) as HardwareType[];
export const HARDWARE_REFERENCE_KINDS = { SOLD: '成交参考', ASKING: '挂牌参考', QUOTE: '供应商报价' } as const;
export type HardwareReferenceKind = keyof typeof HARDWARE_REFERENCE_KINDS;
export const HARDWARE_BATCH_LIMIT = 1000;

export type HardwarePurchaseLine = {
  type: HardwareType;
  brand?: string;
  model: string;
  specification?: string;
  unitPrice: number;
  quantity: number;
  usefulLifeMonths: number;
  residualPercent: number;
  serialNumber?: string;
  notes?: string;
};

export type HardwarePurchaseInput = {
  batchNumber?: string;
  submissionId?: string;
  purchasedOn: string;
  lines: HardwarePurchaseLine[];
};

export type HardwareReferenceInput = {
  amount: number;
  kind: HardwareReferenceKind;
  source: string;
  sourceUrl?: string;
  observedOn: string;
};

export type HardwareUnitUpdate = {
  serialNumber: string;
  notes: string;
  usefulLifeMonths: number;
  residualPercent: number;
  marketReference?: HardwareReferenceInput | null;
};

export type HardwareUnitView = {
  id: string;
  assetNumber: string;
  batchNumber: string;
  purchasedOn: string;
  type: HardwareType;
  brand: string | null;
  model: string;
  specification: string | null;
  unitPrice: number;
  usefulLifeMonths: number;
  residualPercent: number;
  residualEstimate: number;
  serialNumber: string | null;
  notes: string | null;
  marketReference: (HardwareReferenceInput & { stale: boolean }) | null;
};

export type HardwareLibraryResult = {
  rows: HardwareUnitView[];
  total: number;
  page: number;
  pageSize: number;
  asOf: string;
  categories: { type: HardwareType; count: number }[];
};
