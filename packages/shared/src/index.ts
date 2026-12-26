export const APP_NAME = 'BlueCat Store System';

export const AUTH_TOKEN_STORAGE_KEY = 'bluecat.accessToken';
export const AUTH_REFRESH_TOKEN_STORAGE_KEY = 'bluecat.refreshToken';
export const AUTH_USER_STORAGE_KEY = 'bluecat.currentUser';

export type ApiResponse<T> = {
  code: number;
  message: string;
  data: T;
};

export type LoginPayload = {
  username: string;
  password: string;
};

export type LoginResult = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: CurrentUser;
};

export type CurrentUser = {
  id: string;
  username: string;
  nickname: string;
  orgId: string | null;
  storeId: string | null;
  employeeId: string | null;
  positionId: string | null;
  accessibleStoreIds: string[];
  switchableStores?: { id: string; name: string }[];
  sessionVersion?: number;
  roles: string[];
  permissions: string[];
  mustChangePassword?: boolean;
  wechatBoundAt?: string;
  employeeTestSession?: boolean;
  employeeTestAuthorizedBy?: string;
};

export type DataScope = 'ALL' | 'ORG' | 'STORE' | 'SELF' | 'CUSTOM_STORES';

export type DeviceMonitorCurveMetric =
  | 'cpuPercent'
  | 'memoryPercent'
  | 'gpuUsagePercent'
  | 'gpuTemperatureC'
  | 'vramUsedPercent'
  | 'gpuPowerWatts';
export type DeviceMonitorPoint = {
  at: string;
  kind: 'normal' | 'diagnostic' | 'anomaly';
  captureId: string;
  trigger?: string;
  payload: Partial<Record<DeviceMonitorCurveMetric, number | null>> & {
    peaks?: Partial<Record<DeviceMonitorCurveMetric, number>>;
    minima?: Partial<Record<DeviceMonitorCurveMetric, number>>;
    metricCounts?: Partial<Record<DeviceMonitorCurveMetric, number>>;
    sampleCount?: number;
    gpu?: { name?: string; fanPercent?: number | null; graphicsClockMHz?: number | null } | null;
    intervalSeconds?: number;
    uptimeSeconds?: number;
    games?: string[] | null;
    network?: {
      gateway?: string;
      gatewayRttMs?: number | null;
      gatewayProbeLossPercent?: number | null;
      gatewayProbeCount?: number;
      publicTcpConnectMs?: number | null;
      publicProbeStatus?: string;
      downloadBps?: number | null;
      uploadBps?: number | null;
      receiveLinkBps?: number;
      transmitLinkBps?: number;
    } | null;
  };
};

export type DeviceHealthFinding = {
  code: string;
  title: string;
  evidence: string;
  possibleCause: string;
  nextCheck: string;
};

export type DeviceHealthAssessment = {
  scope: 'recent' | 'capture';
  status: 'normal' | 'attention' | 'insufficient' | 'offline';
  reason?: 'awaiting_samples' | 'stale_samples';
  from: string | null;
  to: string | null;
  sampleCount: number;
  missing: string[];
  findings: DeviceHealthFinding[];
};

export * from './hardware'
export * from './store-machine-layout';
export * from './handover';

export type DiningInsights = {
  diningLines: number;
  memberCount: number;
  bothMembers: number;
  repeatMembers: number;
  timeBuckets: number[];
  topProducts: Array<{name: string; lines: number}>;
  topAreas: Array<{name: string; lines: number}>;
  categories: Array<{category: 'food' | 'drink'; lines: number; members: number}>;
  outcomes: Record<string, number>;
  salesDays: number;
  sessionDays: number;
  expectedDays: number;
};

export type GuestReplay = {
  at: string;
  mode: 'replay';
  historyDays: number;
  salesDays: number;
  rows: Array<{
    seat: string;
    area: string;
    elapsed: number | null;
    profile: null | {
      days: number;
      sessions: number;
      minutes: number;
      lastDate: string | null;
      seats: string[];
      bands: number[];
      food: number;
      drink: number;
      products: Array<{ name: string; lines: number }>;
    };
  }>;
};

export type SeatFacts = {
  machine: string; starts: number[]; members: number; memberSessions: number;
  repeat: number; regular: number; preferred: number; short: number; minutes: number;
  diningSessions: number; food: number; drink: number; firstMinutes: number | null;
  products: Array<{name:string;lines:number}>;
};
export type SeatProfile = SeatFacts & {
  area: string; rate: number; fee: number; hours: number; configured: boolean;
  sessions: number; peerRate: number | null; diningRate: number | null;
  advice: Array<{title:string; evidence:string; action:string}>;
};
export type SeatInsights = {
  start:string; end:string; days:number; usageDays:number; salesDays:number;
  matchedLines:number; diningLines:number; rows: SeatProfile[]; notes:string[];
};

export type UsageWindow = {
  start:string; end:string; begin:number; finish:number; visitors:number;
  daily:Array<{day:string;occupiedSeconds:number;starts:number;peak:number;covered:boolean}>;
  machines:Array<{machine:string;area:string;occupiedSeconds:number;starts:number}>;
};
