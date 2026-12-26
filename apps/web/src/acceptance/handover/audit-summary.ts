type Decision = { at: number; by: string; label: string };
type Case = {
  open: boolean;
  tracking?: boolean;
  trail: Decision[];
  follow?: Decision[];
};
export function auditSummary(rows: Case[], day = '') {
  const onDay = (e: Decision) =>
    !day || new Date(e.at + 28800000).toISOString().slice(0, 10) === day;
  const decisions = rows
    .flatMap((r) => r.trail)
    .filter((e) => e.by === '区域督导' && onDay(e));
  const accepted = decisions.filter((e) =>
    /独立到场终核|督导确认接管|督导核准|督导已归档/.test(e.label)
  ).length;
  const returned = decisions.filter((e) => e.label.includes('退回')).length;
  const total = accepted + returned;
  return {
    total,
    accepted,
    returned,
    rate: total ? ((100 * accepted) / total).toFixed(1) + '%' : '—',
    tracked: rows.filter((e) => e.tracking).length,
    waiting: rows.filter((e) => e.tracking && !e.open).length
  };
}

export type RegionalEntry = Omit<Case, 'follow'> & {
  key: string;
  escalated?: boolean;
  access?: string;
  governed?: boolean;
  grantVersion?: number;
  title: string;
  kind: string;
  status: string;
  owner: string;
  due?: number;
  version: number;
  follow: (Decision & { due?: number })[];
};
export type StoreRows = {
  access?: string;
  governed?: boolean;
  grantVersion?: number;
  store: string;
  name: string;
  now: number;
  entries: RegionalEntry[];
};
export const shanghaiTime = (v: number) =>
  new Date(v + 28800000).toISOString().slice(0, 16).replace('T', ' ');
export function regionalReport(
  store: StoreRows,
  from = '',
  to = '',
  kind = ''
) {
  const inRange = (e: Decision) => {
    const day = shanghaiTime(e.at).slice(0, 10);
    return (!from || day >= from) && (!to || day <= to);
  };
  const rows = store.entries
    .filter((r) => !kind || r.kind === kind)
    .map((r) => {
      const trail = r.trail.filter(inRange);
      const follow = r.follow.filter(inRange);
      const due = r.tracking ? r.follow.at(-1)?.due : undefined;
      const late = !!(
        (r.open && r.due && r.due < store.now) ||
        (due && due < store.now)
      );
      const decisions = auditSummary([{ ...r, trail }]);
      return {
        ...r,
        access: store.access,
        governed: store.governed,
        grantVersion: store.grantVersion,
        dueReview: due,
        late,
        decisions,
        activity: trail.length + follow.length
      };
    })
    .filter((r) => r.activity);
  const stats = auditSummary(
    rows.map((r) => ({ ...r, trail: r.trail.filter(inRange) }))
  );
  return {
    store: store.store,
    name: store.name,
    access: store.access,
    rows,
    ...stats,
    open: rows.filter((r) => r.open).length,
    escalated: rows.filter((r) => r.escalated).length,
    late: rows.filter((r) => r.late).length
  };
}
export function regionalCsv(
  reports: ReturnType<typeof regionalReport>[],
  from: string,
  to: string,
  kind: string
) {
  const quote = (x: string | number) => {
    const raw = String(x).replace(/[\r\n\t]/g, ' ');
    return (
      '"' + (/^\s*[=+@-]/.test(raw) ? "'" : '') + raw.replace(/"/g, '""') + '"'
    );
  };
  const data: (number | string)[][] = [
    [
      '起日',
      '止日',
      '分类',
      '门店',
      '事项数',
      '通过次数',
      '退回次数',
      '通过率',
      '当前未结',
      '当前超期',
      '追踪中',
      '待销项',
      '升级待响应'
    ],
    ...reports.map((r) => [
      from,
      to,
      kind || '全部',
      r.name,
      r.rows.length,
      r.accepted,
      r.returned,
      r.rate,
      r.open,
      r.late,
      r.tracked,
      r.waiting,
      r.escalated
    ]),
    [],
    [
      '门店',
      '分类',
      '事项',
      '责任人',
      '当前状态',
      '通过次数',
      '退回次数',
      '追踪',
      '回查时间',
      '是否超期',
      '升级待响应'
    ],
    ...reports.flatMap((r) =>
      r.rows.map((x) => [
        r.name,
        x.kind,
        x.title,
        x.owner ?? '',
        x.status,
        x.decisions.accepted,
        x.decisions.returned,
        x.tracking ? '是' : '否',
        x.dueReview ? shanghaiTime(x.dueReview) : '',
        x.late ? '是' : '否',
        x.escalated ? '是' : '否'
      ])
    )
  ];
  return '\uFEFF' + data.map((line) => line.map(quote).join(',')).join('\r\n');
}
