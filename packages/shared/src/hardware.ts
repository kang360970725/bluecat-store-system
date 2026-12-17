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
  OTHER: '其他',
  KEYBOARD: '键盘',
  MOUSE: '鼠标',
  HEADSET: '耳机',
  MOUSE_PAD: '鼠标垫',
  CHAIR: '电竞椅'
} as const;

export type HardwareType = keyof typeof HARDWARE_TYPES;
export const HARDWARE_TYPE_KEYS = Object.keys(HARDWARE_TYPES) as HardwareType[];
export const HARDWARE_BATCH_LIMIT = 1000;
export type HardwareCategory = { id: string; name: string; type: HardwareType };
export type CatalogInput = {
  category: string;
  type: HardwareType;
  brand: string;
  model: string;
  specification: string;
  estimatedPrice: number | null;
  valuation: number | null;
};
export type CatalogItem = CatalogInput & { id: string; count: number };
export type HardwareGroup = {
  id: string;
  catalogId: string | null;
  type: HardwareType;
  brand: string | null;
  model: string;
  specification: string | null;
  count: number;
};
export type HardwarePurchaseLine = {
  catalogId: string;
  quantity: number;
  unitPrice: number;
  serialNumber?: string;
  notes?: string;
};
export type HardwarePurchaseInput = {
  batchNumber?: string;
  submissionId?: string;
  purchasedOn: string;
  lines: HardwarePurchaseLine[];
};

export type HardwareUnitUpdate = { catalogId?: string; serialNumber: string; notes: string };
export type HardwareUnitView = {
  catalogId: string | null;
  id: string;
  assetNumber: string;
  batchNumber: string;
  purchasedOn: string | null;
  inventoryLocation?: string | null;
  type: HardwareType;
  brand: string | null;
  model: string;
  specification: string | null;
  unitPrice: number | null;
  serialNumber: string | null;
  notes: string | null;
};

export type HardwareLibraryResult = {
  rows: HardwareUnitView[];
  total: number;
  page: number;
  pageSize: number;
  asOf: string;
  categories: { type: HardwareType; count: number }[];
};
