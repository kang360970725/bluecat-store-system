import { guardReportHours } from './usage-report-quality';
type MetricValue = number | null;
type MetricItem = { label: string; previous: MetricValue; current: MetricValue; unit: string; changeRate: MetricValue };

export type DailyReportBasis = 'HANDOVER' | 'CALENDAR';

export type DailyReport = {
  basis?: DailyReportBasis;
  periodStart?: string;
  periodEnd?: string;
  store: { name: string; shortName?: string | null };
  date: string;
  shifts: { productSales?: MetricValue; label: string; amounts: MetricValue[]; handedOverAt: string | null }[];
  visits: { label: string; value: MetricValue }[];
  notes: string[];
};

export const dailyIncomeLabels = ['X 网费', '团购', '饮品', '餐食', '租赁', '零食', '跑腿'];

export type ManagementReport = {
  usageBlocked?: string;
  store: { name: string; shortName?: string | null };
  startDate: string;
  endDate: string;
  groups?: { label: string; metrics: MetricItem[] }[];
  incomeComposition?: { label: string; amount: MetricValue; percentage: MetricValue }[];
  groupPurchase?: { label: string; currentAmount: MetricValue; previousAmount: MetricValue; changeRate: MetricValue }[];
  rankings?: { label: string; note: string | null; unit: string; rows: { label: string; count: number }[] }[];
};

const escapeXml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!
  );

function valueText(value: MetricValue, unit?: string) {
  if (value == null) return '—';
  if (unit === 'PERCENT') return `${(value * 100).toFixed(1)}%`;
  if (unit === 'CURRENCY')
    return `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

export function managementReportSvg(type: 'WEEK' | 'MONTH', report: ManagementReport) {
  report = guardReportHours(report);
  let y = 120;
  const elements: string[] = [];
  function text(value: string, x: number, size = 20, bold = false) {
    return `<text x="${x}" y="${y}" font-size="${size}" fill="#172b4d"${bold ? ' font-weight="700"' : ''}>${escapeXml(value)}</text>`;
  }
  function section(title: string) {
    y += 42;
    elements.push(
      `<rect x="26" y="${y - 27}" width="908" height="38" rx="6" fill="#eaf3ff"/>`,
      text(title, 42, 21, true)
    );
  }
  function row(label: string, values: string[] = []) {
    y += 34;
    const compact = Array.from(label);
    const display = compact.length > 24 ? compact.slice(0, 23).join('') + '…' : label;
    elements.push(text(display, 43, 18), ...values.map((value, index) => text(value, 516 + index * 140, 18)));
  }
  if (report.usageBlocked) {
    elements.push(text(report.usageBlocked + '上机时长待核，相关指标和环比暂以横线显示。', 42, 18));
    y += 24;
  }
  for (const group of report.groups ?? []) {
    section(group.label);
    row('指标', ['上期', '本期', '环比']);
    for (const item of group.metrics)
      row(item.unit === 'HOURS' ? item.label + '（小时）' : item.label, [
        valueText(item.previous, item.unit),
        valueText(item.current, item.unit),
        valueText(item.changeRate, 'PERCENT')
      ]);
  }
  if (report.incomeComposition?.length) {
    section('收入构成');
    for (const item of report.incomeComposition)
      row(item.label, [valueText(item.amount, 'CURRENCY'), valueText(item.percentage, 'PERCENT')]);
  }
  if (report.groupPurchase?.length) {
    section('团购收入构成');
    row('类型', ['上期', '本期', '环比']);
    for (const item of report.groupPurchase)
      row(item.label, [
        valueText(item.previousAmount, 'CURRENCY'),
        valueText(item.currentAmount, 'CURRENCY'),
        valueText(item.changeRate, 'PERCENT')
      ]);
  }
  for (const ranking of report.rankings ?? []) {
    section(ranking.label);
    ranking.rows.forEach((item, index) => row(`${index + 1}. ${item.label}`, [`${item.count}${ranking.unit}`]));
    if (ranking.note || !ranking.rows.length) row(ranking.note ?? '本期无记录');
  }
  const title = `${report.store.shortName || report.store.name} · 运营${type === 'WEEK' ? '周报' : '月报'}`;
  const height = y + 38;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="${height}" font-family="Noto Sans CJK SC, sans-serif"><rect width="960" height="${height}" fill="#fff"/><text x="42" y="56" font-size="32" font-weight="700" fill="#172b4d">${escapeXml(title)}</text><text x="42" y="90" font-size="20" fill="#526071">${escapeXml(report.startDate)} 至 ${escapeXml(report.endDate)}</text>${elements.join('')}</svg>`;
}

function total(parts: MetricValue[]) {
  if (!parts.length || parts.some((v) => v == null || !Number.isFinite(v))) return null;
  return parts.reduce<number>((sum, v) => sum + Math.round(v! * 100), 0) / 100;
}

export function dailyIncome(report: DailyReport) {
  const shifts = report.shifts;
  const column = (i: number) => shifts.map((s) => s.amounts[i] ?? null);
  const network = shifts.map((s) => total([s.amounts[0], s.amounts[1]]));
  const products = shifts.map((s) => s.productSales ?? null);
  const income = shifts.map((s, i) => total([network[i], products[i], s.amounts[4]]));
  const other = shifts.map((s, i) => {
    if (products[i] == null || s.amounts[2] == null || s.amounts[3] == null) return null;
    return total([products[i], ...[2, 3, 5, 6].map((k) => -(s.amounts[k] ?? 0))]);
  });
  const row = (label: string, values: MetricValue[], detail = false) => ({
    label,
    values,
    amount: total(values),
    detail
  });
  return {
    network: total(network),
    income: total(income),
    rows: [
      row('网费合计', network),
      row('X 网费', column(0), true),
      row('团购', column(1), true),
      row('商品合计', products),
      ...[2, 3, 5, 6].map((i) =>
        row(
          dailyIncomeLabels[i],
          shifts.map((s) => s.amounts[i] ?? (s.amounts[2] != null && s.amounts[3] != null ? 0 : null)),
          true
        )
      ),
      row('其他商品', other, true),
      row('租赁', column(4)),
      row('收入总计', income)
    ]
  };
}

function wrapped(text: string, limit: number) {
  const lines: string[] = [];
  let buf = '',
    units = 0;
  for (const ch of text) {
    const w = ch.charCodeAt(0) < 128 ? 0.58 : 1;
    if (units + w > limit) {
      lines.push(buf);
      buf = '';
      units = 0;
    }
    buf += ch;
    units += w;
  }
  if (buf) lines.push(buf);
  return lines;
}

export function dailyReportSvg(report: DailyReport) {
  const summary = dailyIncome(report);
  const ink = '#142e50',
    muted = '#506783',
    blue = '#1557ba';
  const parts: string[] = [];
  const box = (x: number, y: number, w: number, h: number, fill: string, r = 0) =>
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`);
  const text = (s: string, x: number, y: number, size = 24, color = ink, bold = false, end = false) =>
    parts.push(
      `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${bold ? 700 : 400}" text-anchor="${end ? 'end' : 'start'}">${escapeXml(s)}</text>`
    );
  const money = (n: MetricValue) => valueText(n, 'CURRENCY');
  const title = report.store.shortName || report.store.name;
  const names = wrapped(title, 21);
  let y = 58;
  for (const name of names) {
    text(name, 42, y, 32, ink, true);
    y += 42;
  }
  text('运营日报', 1038, 58, 29, blue, true, true);
  text(report.date + '   /   ' + (report.basis === 'CALENDAR' ? '自然日' : '交班日'), 42, y, 23, muted);
  y += 28;
  box(32, y, 1016, 134, '#12376a', 18);
  box(539, y + 26, 2, 82, '#426291');
  text('当日收入', 64, y + 43, 24, '#d1e5ff');
  text(money(summary.income), 64, y + 101, 45, 'white', true);
  text('当日网费 · X 网费 + 团购', 577, y + 43, 24, '#d1e5ff');
  text(money(summary.network), 577, y + 101, 43, 'white', true);
  y += 157;
  const multiple = report.shifts.length > 1;
  const columns = multiple ? [...report.shifts.map((s) => s.label), '全天合计'] : ['全天合计'];
  const right = (i: number) => 1022 - (columns.length - 1 - i) * 264;
  box(32, y, 1016, 54, '#e5eef9', 10);
  text('收入项目', 56, y + 36, 23, ink, true);
  columns.forEach((s, i) => text(s, right(i), y + 36, 23, ink, true, true));
  y += 54;
  for (const row of summary.rows) {
    const last = row.label === '收入总计';
    const height = last ? 68 : row.detail ? 47 : 56;
    if (!row.detail) box(32, y, 1016, height, last ? '#dcecff' : '#f2f6fc');
    const baseline = y + height / 2 + 9;
    if (row.detail) box(61, baseline - 10, 7, 7, '#9fb5cd', 3);
    text(
      row.label,
      row.detail ? 85 : 56,
      baseline,
      row.detail ? 23 : 25,
      last ? blue : row.detail ? muted : ink,
      !row.detail
    );
    (multiple ? [...row.values, row.amount] : [row.amount]).forEach((amount, i) => {
      const value = money(amount);
      text(
        value,
        right(i),
        baseline,
        Math.min(last ? 29 : row.detail ? 23 : 25, Math.floor(365 / value.length)),
        amount == null ? muted : last ? blue : ink,
        !row.detail,
        true
      );
    });
    y += height;
  }
  y += 22;
  if (report.visits.length) {
    box(32, y, 1016, 109, '#eff8f7', 14);
    report.visits.forEach((v, i) => {
      const x = 56 + i * (1016 / report.visits.length);
      text(v.label.replace('（已核实）', ''), x, y + 36, 22, '#33615e');
      text(valueText(v.value), x, y + 83, 34, '#12635c', true);
    });
    y += 132;
  }
  const pending = report.notes.filter((n) => n.startsWith('商品明细待核'));
  if (pending.length) {
    const alerts = pending.flatMap((n) =>
      wrapped(n.replace('商品明细待核', '').replace('。暂不显示未核实的分类金额。', ''), 46)
    );
    box(32, y, 1016, 72 + alerts.length * 32, '#fff4df', 12);
    text('商品分类待核 · 未确认的金额以横线表示', 54, y + 35, 22, '#8e5005', true);
    alerts.forEach((s, i) => text(s, 54, y + 70 + i * 32, 20, '#864e08'));
    y += 90 + alerts.length * 32;
  }
  for (const note of report.notes.filter((n) => !pending.includes(n))) {
    for (const s of wrapped(note, 47)) {
      text(s, 43, y + 22, 20, muted);
      y += 31;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="${y + 30}" font-family="Noto Sans CJK SC, PingFang SC, sans-serif"><rect width="100%" height="100%" fill="white"/>${parts.join('')}</svg>`;
}
