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
export const HARDWARE_REFERENCE_KINDS = { SOLD: '成交参考', ASKING: '挂牌参考', QUOTE: '供应商报价' } as const;
export type HardwareReferenceKind = keyof typeof HARDWARE_REFERENCE_KINDS;
export const HARDWARE_BATCH_LIMIT = 1000;

export type HardwarePurchaseLine = HardwarePartnerLinks & {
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

export type HardwareUnitUpdate = HardwarePartnerLinks & {
  serialNumber: string;
  notes: string;
  usefulLifeMonths: number;
  residualPercent: number;
  marketReference?: HardwareReferenceInput | null;
};

export type HardwareUnitView = HardwarePartnerLinks & {
  weeklyMarket?: Pick<HardwareMarketRow, "reference" | "buyback" | "needsSpec" | "retail" | "missing" | "model" | "points">;
  pricingModel?: string | null;
  estimatedOriginal?: number | null;
  manufacturerName?: string | null;
  supplierName?: string | null;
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
  usefulLifeMonths: number;
  residualPercent: number;
  residualEstimate: number | null;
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

export const HARDWARE_PARTNER_ROLES = { MANUFACTURER: '厂商', SUPPLIER: '供应商', BOTH: '厂商兼供应商' } as const;
export type HardwarePartnerInput = {
  name: string;
  role: keyof typeof HARDWARE_PARTNER_ROLES;
  contact?: string | null;
  phone?: string | null;
  website?: string | null;
  notes?: string | null;
  active: boolean;
};
export type HardwarePartner = HardwarePartnerInput & { id: string };
export type HardwarePartnerLinks = { manufacturerId?: string | null; supplierId?: string | null };

export type MarketPoint = {
  source: string; url: string; observedOn: string; amount: number;
  kind: 'REFERENCE' | 'ASKING_MEDIAN' | 'BUYBACK' | 'NEW'; model: string;
};
export type HardwareMarketRow = {
  type: HardwareType; model: string; aliases: string[]; quantity: number; needsSpec: boolean;
  missing: string; retail: number | null;
  reference: number | null; buyback: number | null; points: MarketPoint[];
};
export type HardwareMarketReport = {
  asOf: string; week: string; sources: string[]; pending: string[]; rows: HardwareMarketRow[];
  weeks: string[]; freshnessDays: number;
};

export type MarketProgress = {
  id: string; running: boolean; total: number; completed: number; current: string; count: number;
  failed: string[]; type?: HardwareType; models: string[]; quantity: number; matched: number;
};
export type PricingUnit = {
  id: string; assetNumber: string; location: string; model: string; pricingModel: string | null;
};
