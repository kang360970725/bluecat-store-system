import { BadRequestException } from '@nestjs/common';
import type { UsageWindow } from '@bluecat/shared';
import type { V2UsageAnalytics } from './v2-usage-analytics.service';

export function minute(value: string) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))
    throw new BadRequestException('请选择有效的起止时刻');
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}
type Source = Omit<UsageWindow, 'machines'> & {
  contractVersion: string;
  ruleVersion: string;
  externalStoreId: string;
  rows: Omit<UsageWindow['machines'][number], 'area'>[];
};
function invalid(): never {
  throw new BadRequestException('时段分析数据格式或范围不匹配');
}
function count(n: number, max = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(n) && n >= 0 && n <= max ? n : invalid();
}
export function windowReport(
  source: Source,
  usage: V2UsageAnalytics,
  store: string,
  start: string,
  end: string,
  begin: number,
  finish: number
): UsageWindow {
  const days = 1 + (Date.parse(end) - Date.parse(start)) / 86400000;
  const seconds = ((finish - begin + 1440) % 1440) * 60;
  if (
    source?.contractVersion !== '1.0' ||
    source.ruleVersion !== 'usage-window-v1' ||
    source.externalStoreId !== store.toUpperCase() ||
    source.start !== start ||
    source.end !== end ||
    source.begin !== begin ||
    source.finish !== finish ||
    usage.externalStoreId?.toUpperCase() !== store.toUpperCase() ||
    usage.start !== start ||
    usage.end !== end ||
    !Array.isArray(source.daily) ||
    source.daily.length !== days ||
    !Array.isArray(source.rows)
  )
    invalid();
  const machines = new Map<string, UsageWindow['machines'][number]>();
  for (const m of usage.machines) {
    const machine = m.machineNumber.trim().toUpperCase();
    machines.set(machine, {
      machine,
      area: m.areaName,
      occupiedSeconds: 0,
      starts: 0
    });
  }
  const seen = new Set<string>();
  for (const r of source.rows) {
    if (
      typeof r?.machine !== 'string' ||
      !r.machine.trim() ||
      r.machine.length > 100
    )
      invalid();
    const machine = r.machine.trim().toUpperCase();
    if (seen.has(machine)) invalid();
    seen.add(machine);
    machines.set(machine, {
      machine,
      area: machines.get(machine)?.area ?? '未同步',
      occupiedSeconds: count(r.occupiedSeconds, days * seconds),
      starts: count(r.starts)
    });
  }
  const daily = source.daily.map((r, i) => {
    if (
      r?.day !==
        new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10) ||
      typeof r.covered !== 'boolean'
    )
      invalid();
    return {
      day: r.day,
      covered: r.covered,
      occupiedSeconds: count(r.occupiedSeconds, machines.size * seconds),
      starts: count(r.starts),
      peak: count(r.peak, machines.size)
    };
  });
  const items = [...machines.values()].sort(
    (a, b) =>
      b.occupiedSeconds - a.occupiedSeconds ||
      a.machine.localeCompare(b.machine)
  );
  const starts = daily.reduce((a, b) => a + b.starts, 0);
  if (
    items.reduce((a, b) => a + b.starts, 0) !== starts ||
    Math.abs(
      items.reduce((a, b) => a + b.occupiedSeconds, 0) -
        daily.reduce((a, b) => a + b.occupiedSeconds, 0)
    ) >
      days + items.length
  )
    invalid();
  return {
    start,
    end,
    begin,
    finish,
    visitors: count(source.visitors, starts),
    daily,
    machines: items
  };
}
