import { DEVICE_OFFLINE_MS } from './device-access';
import { MINUTE } from './device-retention-policy';
import type {
  DeviceHealthAssessment,
  DeviceHealthFinding,
  DeviceMonitorPoint
} from '@bluecat/shared';

type Payload = DeviceMonitorPoint['payload'] & { device?: string };
export type DeviceHealthPoint = Pick<DeviceMonitorPoint, 'kind' | 'trigger'> & {
  at: Date;
  payload: Payload;
};
type MetricReader = (payload: Payload) => number | null | undefined;
type Check = Omit<DeviceHealthFinding, 'evidence'> & {
  read: MetricReader;
  threshold: number;
  unit: string;
  coveredByAnomaly?: string;
};

const RECENT_MS = 15 * MINUTE;
const MAX_NORMAL_UPLOAD_MS = 3 * MINUTE;
const UPLOAD_GRACE_MS = 20_000;
const cpu: MetricReader = (p) => p.cpuPercent;
const memory: MetricReader = (p) => p.memoryPercent;
const gpuTemp: MetricReader = (p) => p.gpuTemperatureC;
const vram: MetricReader = (p) => p.vramUsedPercent;
const link: MetricReader = (p) => p.network?.receiveLinkBps;
const gatewayRTT: MetricReader = (p) => p.network?.gatewayRttMs;
const gatewayLoss: MetricReader = (p) =>
  (p.network?.gatewayProbeCount ?? 0) >= 5
    ? p.network?.gatewayProbeLossPercent
    : null;
const publicStatus: MetricReader = (p) =>
  p.network?.publicProbeStatus === 'failed'
    ? 1
    : p.network?.publicProbeStatus === 'ok'
      ? 0
      : null;

const checks: Check[] = [
  {
    code: 'cpu_pressure',
    title: 'CPU 持续高负载',
    read: cpu,
    threshold: 90,
    unit: '%',
    possibleCause: '游戏、后台更新或其他进程持续占用 CPU。',
    nextCheck: '打开任务管理器按 CPU 排序，比较同游戏同场景下的其他机位。'
  },
  {
    code: 'memory_pressure',
    title: '内存持续接近用满',
    read: memory,
    threshold: 90,
    unit: '%',
    possibleCause: '游戏与后台进程合计占用较高，也可能有进程占用持续增长。',
    nextCheck: '检查进程内存和提交量，观察退出游戏后占用是否回落。'
  },
  {
    code: 'gpu_hot',
    title: '显卡持续高温',
    read: gpuTemp,
    threshold: 85,
    unit: '°C',
    coveredByAnomaly: 'gpu_hot',
    possibleCause: '散热能力不足、环境温度较高或游戏负载较重。',
    nextCheck: '结合风扇和主频，并与同型号机位比较；检查风道、积灰和风扇。'
  },
  {
    code: 'vram_pressure',
    title: '显存持续接近用满',
    read: vram,
    threshold: 95,
    unit: '%',
    possibleCause: '纹理画质、分辨率或多个应用的显存需求较高。',
    nextCheck: '关闭占显存的后台应用，降低纹理设置复测卡顿是否缓解。'
  },
  {
    code: 'gateway_delay',
    title: '默认网关延迟持续偏高',
    read: gatewayRTT,
    threshold: 15,
    unit: 'ms',
    possibleCause: '客机到店内网关的链路拥堵，或网关对探测应答降优先级。',
    nextCheck: '比较同店其他机位的网关延迟，结合实际游戏和联网表现判断。'
  },
  {
    code: 'gateway_loss',
    title: '网关探测反复丢包',
    read: gatewayLoss,
    threshold: 15,
    unit: '%',
    coveredByAnomaly: 'gateway_loss',
    possibleCause: '店内链路不稳，或网关限制 ICMP 应答。',
    nextCheck: '比较其他机位，并检查网线、交换机端口和网关负载。'
  }
];

const triggers: Record<string, DeviceHealthFinding> = {
  link_lost: {
    code: 'link_lost',
    title: '终端捕获到网卡链路丢失',
    evidence: '此前有网口连接速率，随后终端检测到链路或默认网卡不可用。',
    possibleCause: '网线或端口中断、网卡禁用，或默认路由切换。',
    nextCheck: '核对现场网卡状态、交换机端口日志和同店其他机位。'
  },
  gateway_loss: {
    code: 'gateway_loss',
    title: '终端捕获到连续网关探测失败',
    evidence: '连续 3 次默认网关探测未收到有效应答。',
    possibleCause: '到店内网关的链路异常，或 ICMP 应答受限。',
    nextCheck: '比较其他机位，再检查该机位的网线、交换机端口及网关。'
  },
  gpu_hot: {
    code: 'gpu_hot',
    title: '终端捕获到显卡高温',
    evidence: '终端检测到显卡连续 3 个采样达到 85°C。',
    possibleCause: '环境温度、散热或较高负载导致温度上升。',
    nextCheck: '结合温度前后的风扇、主频和功耗，检查散热并与同型号机位比较。'
  }
};

function usable(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function durationRun(
  points: DeviceHealthPoint[],
  read: MetricReader,
  accepts: (value: number) => boolean
) {
  let start: Date | undefined;
  let previous: Date | undefined;
  let count = 0;
  let longest: { seconds: number; count: number } | undefined;
  for (const point of points) {
    const value = read(point.payload);
    if (!usable(value) || !accepts(value)) {
      start = previous = undefined;
      count = 0;
      continue;
    }
    const maxGap =
      point.kind === 'normal'
        ? (point.payload.intervalSeconds ?? 10) * 2500
        : 2500;
    if (!previous || +point.at - +previous > maxGap) {
      start = point.at;
      count = 0;
    }
    previous = point.at;
    count++;
    const seconds = Math.floor((+point.at - +(start ?? point.at)) / 1000);
    if (count >= 3 && seconds >= 18 && seconds >= (longest?.seconds ?? 0))
      longest = { seconds, count };
  }
  return longest;
}

function evidence(run: { seconds: number; count: number }, condition: string) {
  return `${run.count} 个连续采样${condition}，持续约 ${run.seconds} 秒。`;
}

export function assessDeviceHealth(
  newestFirst: DeviceHealthPoint[],
  options: {
    now: Date;
    scope: DeviceHealthAssessment['scope'];
    deviceId: string | null;
    lastSeenAt: Date | null;
    enabled: boolean;
  }
): DeviceHealthAssessment {
  const { now, scope } = options;
  const points = newestFirst
    .filter(
      (point) =>
        scope === 'capture' ||
        (+point.at >= +now - RECENT_MS &&
          +point.at <= +now + 5000 &&
          !!options.deviceId &&
          point.payload.device === options.deviceId)
    )
    .reverse();
  const latest = points.at(-1);
  const base = {
    scope,
    from: points[0]?.at.toISOString() ?? null,
    to: latest?.at.toISOString() ?? null,
    sampleCount: points.length,
    missing: [],
    findings: []
  };
  if (
    scope === 'recent' &&
    options.enabled &&
    options.lastSeenAt &&
    +now - +options.lastSeenAt >= DEVICE_OFFLINE_MS
  ) {
    return {
      ...base,
      status: 'offline',
      findings: [
        {
          code: 'offline',
          title: '机位离线',
          evidence: '超过 90 秒未收到终端上报。',
          possibleCause: '客机关机、终端服务停止或网络中断。',
          nextCheck: '检查客机是否开机、Windows 服务状态和到管理后台的网络。'
        }
      ]
    };
  }
  if (scope === 'recent') {
    if (!options.enabled) return { ...base, status: 'insufficient' };
    if (!latest)
      return { ...base, status: 'insufficient', reason: 'awaiting_samples' };
    // A regular batch can arrive with its latest sample already one interval old.
    const intervalSeconds = Math.min(
      60,
      Math.max(5, latest.payload.intervalSeconds ?? 10)
    );
    const freshnessMs =
      MAX_NORMAL_UPLOAD_MS + intervalSeconds * 1000 + UPLOAD_GRACE_MS;
    if (+now - +latest.at > freshnessMs)
      return { ...base, status: 'insufficient', reason: 'stale_samples' };
  }

  const trigger = points.find(
    (point) => point.kind === 'anomaly' && point.trigger
  )?.trigger;
  const incident = trigger
    ? Object.hasOwn(triggers, trigger) && triggers[trigger]
    : undefined;
  const findings: DeviceHealthFinding[] = incident ? [incident] : [];
  for (const {
    read,
    threshold,
    unit,
    coveredByAnomaly,
    ...finding
  } of checks) {
    if (trigger && coveredByAnomaly === trigger) continue;
    const run = durationRun(points, read, (value) => value >= threshold);
    if (run)
      findings.push({
        ...finding,
        evidence: evidence(run, `达到 ${threshold}${unit}`)
      });
  }

  const previousGigabit = points.reduce(
    (last, { payload }, index) =>
      (link(payload) ?? 0) >= 1_000_000_000 ? index : last,
    -1
  );
  const lowLink =
    previousGigabit >= 0
      ? durationRun(
          points.slice(previousGigabit + 1),
          link,
          (value) => value > 0 && value <= 100_000_000
        )
      : undefined;
  const currentLink = latest ? (link(latest.payload) ?? 0) : 0;
  if (lowLink && currentLink > 0 && currentLink <= 100_000_000) {
    findings.push({
      code: 'link_negotiation',
      title: '网卡协商速率下降',
      evidence: evidence(
        lowLink,
        '为 100 Mbps 或以下，同一时段曾上报至少 1 Gbps'
      ),
      possibleCause: '网线、端口或网卡协商设置导致降速。',
      nextCheck: '对照端口规格，检查网线并更换端口复测。'
    });
  }

  const publicRun = durationRun(points, publicStatus, (value) => value === 1);
  if (
    publicRun &&
    !findings.some(
      ({ code }) =>
        code === 'gateway_loss' ||
        code === 'gateway_delay' ||
        code === 'link_lost'
    )
  ) {
    findings.push({
      code: 'public_probe_failed',
      title: '公网探测连续失败',
      evidence: evidence(publicRun, '显示指定目标 TCP 连接失败'),
      possibleCause: '公网探测目标不可用、DNS、门店出口或上游网络异常。',
      nextCheck: '换另一个可信目标复测，和同店机位及网关探测结果一起对照。'
    });
  }

  const coverage = [
    { name: 'CPU', read: cpu },
    { name: '内存', read: memory },
    { name: '显卡温度', read: gpuTemp },
    { name: '显存', read: vram },
    { name: '网关', read: gatewayLoss },
    { name: '公网探测', read: publicStatus }
  ];
  const missing = coverage
    .filter(({ read }) => !durationRun(points, read, () => true))
    .map(({ name }) => name);
  const coreCovered = !missing.includes('CPU') && !missing.includes('内存');
  return {
    ...base,
    missing,
    findings,
    status: findings.length
      ? 'attention'
      : coreCovered
        ? 'normal'
        : 'insufficient'
  };
}
