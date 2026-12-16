import { BadRequestException } from '@nestjs/common';
import type { SeatFacts, SeatInsights, SeatProfile } from '@bluecat/shared';
import type { V2UsageAnalytics } from './v2-usage-analytics.service';

function invalid(): never {
  throw new BadRequestException('机位画像数据格式或范围不匹配');
}
function count(n: number, max = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(n) && n >= 0 && n <= max ? n : invalid();
}
function facts(r: SeatFacts): SeatFacts {
  if (
    !r ||
    typeof r.machine !== 'string' ||
    !r.machine.trim() ||
    !Array.isArray(r.starts) ||
    r.starts.length !== 24 ||
    !Array.isArray(r.products) ||
    r.products.length > 3
  )
    invalid();
  const starts = r.starts.map((n) => count(n));
  const sessions = starts.reduce((a, b) => a + b, 0);
  const memberSessions = count(r.memberSessions, sessions),
    members = count(r.members, memberSessions);
  const repeat = count(r.repeat, members),
    regular = count(r.regular, repeat);
  const food = count(r.food),
    drink = count(r.drink);
  return {
    machine: r.machine.trim().toUpperCase(),
    starts,
    memberSessions,
    members,
    repeat,
    regular,
    preferred: count(r.preferred, regular),
    short: count(r.short, sessions),
    minutes: count(r.minutes),
    diningSessions: count(
      r.diningSessions,
      Math.min(memberSessions, food + drink)
    ),
    food,
    drink,
    firstMinutes: r.firstMinutes === null ? null : count(r.firstMinutes),
    products: r.products.map((p) => {
      if (typeof p?.name !== 'string' || p.name.length > 256) invalid();
      return { name: p.name, lines: count(p.lines, food + drink) };
    })
  };
}
function median(ns: number[]) {
  if (ns.length < 3) return null;
  ns.sort((a, b) => a - b);
  return (
    (ns[Math.floor(ns.length / 2)] + ns[Math.floor((ns.length - 1) / 2)]) / 2
  );
}
function advise(row: SeatProfile, peers: SeatProfile[], dining: boolean) {
  const baseline = median(peers.map((p) => p.rate));
  row.peerRate = baseline;
  if (baseline === null) return;
  if (
    baseline >= 10 &&
    baseline - row.rate >= 10 &&
    row.rate <= baseline * 0.75
  )
    row.advice.push({
      title: '检查低上座机位',
      evidence: `上座率 ${row.rate.toFixed(1)}%，同区其他 ${peers.length} 台中位数 ${baseline.toFixed(1)}%。`,
      action:
        '先核对停用、维修及开通日期，再检查外设、座椅和空调直吹。处理后对比下一完整周的同区差距。'
    });
  if (row.sessions >= 20) {
    const short = (100 * row.short) / row.sessions;
    const typical = median(
      peers
        .filter((p) => p.sessions >= 20)
        .map((p) => (100 * p.short) / p.sessions)
    );
    if (typical !== null && short >= 20 && short - typical >= 10)
      row.advice.push({
        title: '排查频繁短时上机',
        evidence: `${row.sessions} 次中有 ${row.short} 次不足 15 分钟，同区中位数 ${typical.toFixed(1)}%。`,
        action:
          '先排除换机和测试记录，再检查网络、游戏启动及外设。下周复查短时上机占比。'
      });
  }
  if (
    dining &&
    row.memberSessions >= 20 &&
    row.diningRate !== null &&
    row.rate >= baseline
  ) {
    const normal = median(
      peers
        .filter((p) => p.memberSessions >= 20 && p.diningRate !== null)
        .map((p) => p.diningRate!)
    );
    if (normal !== null && normal - row.diningRate >= 10)
      row.advice.push({
        title: '核查餐饮下单体验',
        evidence: `会员上机中 ${row.diningRate.toFixed(1)}% 匹配到餐饮，同区中位数 ${normal.toFixed(1)}%。`,
        action:
          '核对机号和订单匹配，再实测点单入口与配送。下周比较匹配率和顾客反馈。'
      });
  }
}

export function seatReport(
  data: Pick<
    SeatInsights,
    'start' | 'end' | 'salesDays' | 'matchedLines' | 'diningLines'
  > & {
    rows: SeatFacts[];
    externalStoreId: string;
    contractVersion: string;
    ruleVersion: string;
    sessionDays: number;
  },
  usage: V2UsageAnalytics,
  store: string,
  start: string,
  end: string
): SeatInsights {
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
  if (
    data?.contractVersion !== '1.0' ||
    data.ruleVersion !== 'seat-v1' ||
    data.externalStoreId !== store.toUpperCase() ||
    data.start !== start ||
    data.end !== end ||
    !Array.isArray(data.rows) ||
    usage.externalStoreId?.toUpperCase() !== store.toUpperCase() ||
    usage.start !== start ||
    usage.end !== end
  )
    invalid();
  const byId = new Map<string, SeatFacts>();
  for (const source of data.rows) {
    const item = facts(source);
    if (byId.has(item.machine)) invalid();
    byId.set(item.machine, item);
  }
  const usageDays = Math.min(
    count(data.sessionDays, days),
    new Set(usage.coverageDays).size
  );
  const salesDays = count(data.salesDays, days),
    diningLines = count(data.diningLines),
    matchedLines = count(data.matchedLines, diningLines);
  const rows: SeatProfile[] = usage.machines.map((m) => {
    const machine = m.machineNumber.trim().toUpperCase();
    const item = byId.get(machine) ?? {
      machine,
      starts: Array(24).fill(0) as number[],
      members: 0,
      memberSessions: 0,
      repeat: 0,
      regular: 0,
      preferred: 0,
      short: 0,
      minutes: 0,
      diningSessions: 0,
      food: 0,
      drink: 0,
      firstMinutes: null,
      products: []
    };
    byId.delete(machine);
    return {
      ...item,
      area: m.areaName,
      configured: m.configured,
      rate: m.utilizationRate,
      hours: m.usageHours,
      fee: m.feeConsumption,
      sessions: item.starts.reduce((a, b) => a + b, 0),
      peerRate: null,
      diningRate: item.memberSessions
        ? (100 * item.diningSessions) / item.memberSessions
        : null,
      advice: []
    };
  });
  const notes: string[] = [];
  if (byId.size)
    notes.push(`${byId.size} 台机号与上机清单不一致，请刷新数据或同步机位。`);
  if (
    usageDays < days ||
    days < 7 ||
    end >= new Date(Date.now() + 28800000).toISOString().slice(0, 10)
  )
    notes.push('请选取至少 7 个有完整记录的历史日再做机位对比。');
  const compare = !notes.length;
  const dining =
    salesDays === days && diningLines > 0 && matchedLines / diningLines >= 0.6;
  if (!dining)
    notes.push('销售日期缺失、无餐饮明细或全店匹配率低于 60%，暂停餐饮建议。');
  if (compare) {
    const valid = rows.filter(
      (r) =>
        r.configured &&
        r.area &&
        !r.area.includes('未分') &&
        r.rate >= 0 &&
        r.rate <= 100
    );
    for (const row of valid)
      advise(
        row,
        valid.filter((p) => p !== row && p.area === row.area),
        dining
      );
  }
  rows.sort(
    (a, b) =>
      b.advice.length - a.advice.length ||
      a.rate - b.rate ||
      a.machine.localeCompare(b.machine)
  );
  return {
    start,
    end,
    days,
    usageDays,
    salesDays,
    diningLines,
    matchedLines,
    rows,
    notes
  };
}
