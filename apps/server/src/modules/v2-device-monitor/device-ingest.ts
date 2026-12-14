import { BadRequestException } from '@nestjs/common';
import type { DeviceMonitorCurveMetric } from '@bluecat/shared';
import type { Prisma } from '@prisma/client';
import type { DeviceSample } from './device-telemetry-store';

type ObjectValue = Record<string, unknown>;

function record(value: unknown): ObjectValue {
  if (typeof value !== 'object' || !value || Array.isArray(value))
    throw new BadRequestException('终端数据格式无效');
  return value as ObjectValue;
}

function selectMetrics(
  value: ObjectValue,
  keys: readonly string[]
): Prisma.InputJsonObject {
  const clean: Record<string, number | null> = {};
  for (const key of keys) {
    const metric = value[key];
    if (
      metric === null ||
      (typeof metric === 'number' && Number.isFinite(metric) && metric >= 0)
    )
      clean[key] = metric;
  }
  return clean;
}

const curveMetrics = Object.keys({
  cpuPercent: true,
  memoryPercent: true,
  gpuUsagePercent: true,
  gpuTemperatureC: true,
  vramUsedPercent: true,
  gpuPowerWatts: true
} satisfies Record<DeviceMonitorCurveMetric, true>);

const networkNumbers = [
  'gatewayRttMs',
  'gatewayProbeLossPercent',
  'gatewayProbeCount',
  'gatewaySentDelta',
  'gatewayFailedDelta',
  'publicTcpConnectMs',
  'downloadBps',
  'uploadBps',
  'receiveLinkBps',
  'transmitLinkBps'
];

export function parseDeviceIngest(raw: unknown, now: Date) {
  const body = record(raw);
  if (
    body.schema !== 1 ||
    typeof body.device !== 'string' ||
    !/^[a-f0-9]{32}$/.test(body.device) ||
    typeof body.version !== 'string' ||
    !/^[a-z0-9.+-]{1,40}$/i.test(body.version) ||
    !Array.isArray(body.points) ||
    body.points.length > 32
  ) {
    throw new BadRequestException('终端上报格式无效');
  }
  const points = (body.points as unknown[]).map((rawPoint): DeviceSample => {
    const point = record(rawPoint);
    const { kind, captureId, trigger } = point;
    if (
      typeof point.at !== 'string' ||
      point.at.length > 35 ||
      (kind !== 'normal' && kind !== 'diagnostic' && kind !== 'anomaly') ||
      typeof captureId !== 'string' ||
      (kind === 'normal'
        ? captureId !== ''
        : !/^[a-z0-9-]{1,64}$/i.test(captureId)) ||
      (trigger !== undefined &&
        (typeof trigger !== 'string' || !/^[a-z_]{1,40}$/.test(trigger)))
    ) {
      throw new BadRequestException('采样记录格式无效');
    }
    const at = new Date(point.at);
    if (!Number.isFinite(+at) || +at > +now + 120_000)
      throw new BadRequestException('终端采样时间无效，请检查客机时钟');
    const payload = record(point.payload);
    const network =
      payload.network == null ? undefined : record(payload.network);
    const gpu = payload.gpu == null ? undefined : record(payload.gpu);
    const data: Prisma.InputJsonObject = {
      ...selectMetrics(payload, [
        ...curveMetrics,
        'uptimeSeconds',
        'intervalSeconds'
      ]),
      peaks: selectMetrics(
        payload.peaks == null ? {} : record(payload.peaks),
        curveMetrics
      ),
      minima: selectMetrics(
        payload.minima == null ? {} : record(payload.minima),
        curveMetrics
      ),
      metricCounts: selectMetrics(
        payload.metricCounts == null ? {} : record(payload.metricCounts),
        curveMetrics
      ),
      games: Array.isArray(payload.games)
        ? (payload.games as unknown[])
            .filter((name): name is string => typeof name === 'string')
            .slice(0, 20)
            .map((name) => name.slice(0, 100))
        : null,
      network: network
        ? {
            ...selectMetrics(network, networkNumbers),
            gateway:
              typeof network.gateway === 'string'
                ? network.gateway.slice(0, 64)
                : null,
            publicProbeTarget:
              typeof network.publicProbeTarget === 'string'
                ? network.publicProbeTarget.slice(0, 255)
                : null,
            publicProbeStatus:
              network.publicProbeStatus === 'ok' ||
              network.publicProbeStatus === 'failed'
                ? network.publicProbeStatus
                : null
          }
        : null,
      gpu: gpu
        ? {
            ...selectMetrics(gpu, [
              'fanPercent',
              'graphicsClockMHz',
              'vramUsedBytes',
              'vramTotalBytes'
            ]),
            name: typeof gpu.name === 'string' ? gpu.name.slice(0, 100) : null
          }
        : null,
      device: body.device as string
    };
    return { at, kind, captureId, trigger, payload: data };
  });
  return { device: body.device, version: body.version, points };
}
