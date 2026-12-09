type MetricValue = number | null;
type MetricItem = { label: string; previous: MetricValue; current: MetricValue; unit: string; changeRate: MetricValue };

export type DailyReportBasis = 'HANDOVER' | 'CALENDAR';

export type DailyReport = {
  basis?: DailyReportBasis;
  periodStart?: string;
  periodEnd?: string;
  store: { name: string; shortName?: string | null };
  date: string;
  shifts: { label: string; amounts: MetricValue[]; handedOverAt: string | null }[];
  visits: { label: string; value: MetricValue }[];
  notes: string[];
};

export const dailyIncomeLabels = ['X 网费', '团购', '饮品', '餐食', '租赁', '零食', '跑腿'];

export type ManagementReport = {
  store: { name: string; shortName?: string | null };
  startDate: string;
  endDate: string;
  groups?: { label: string; metrics: MetricItem[] }[];
  incomeComposition?: { label: string; amount: MetricValue; percentage: MetricValue }[];
  groupPurchase?: { label: string; currentAmount: MetricValue; previousAmount: MetricValue; changeRate: MetricValue }[];
  rankings?: { label: string; note: string | null; unit: string; rows: { label: string; count: number }[] }[];
};

const escapeXml = (value: string) => value.replace(/[&<>"']/g, (character) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[character]!
));

function valueText(value: MetricValue, unit?: string) {
  if (value == null) return '—';
  if (unit === 'PERCENT') return `${(value * 100).toFixed(1)}%`;
  if (unit === 'CURRENCY') return `¥${value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

export function managementReportSvg(type: 'WEEK' | 'MONTH', report: ManagementReport) {
  let y = 120;
  const elements: string[] = [];
  function text(value: string, x: number, size = 20, bold = false) {
    return `<text x="${x}" y="${y}" font-size="${size}" fill="#172b4d"${bold ? ' font-weight="700"' : ''}>${escapeXml(value)}</text>`;
  }
  function section(title: string) {
    y += 42;
    elements.push(`<rect x="26" y="${y - 27}" width="908" height="38" rx="6" fill="#eaf3ff"/>`, text(title, 42, 21, true));
  }
  function row(label: string, values: string[] = []) {
    y += 34;
    const compact = Array.from(label);
    const display = compact.length > 24 ? compact.slice(0, 23).join('') + '…' : label;
    elements.push(text(display, 43, 18), ...values.map((value, index) => text(value, 516 + index * 140, 18)));
  }
  for (const group of report.groups ?? []) {
    section(group.label);
    row('指标', ['上期', '本期', '环比']);
    for (const item of group.metrics) row(item.label, [
      valueText(item.previous, item.unit), valueText(item.current, item.unit), valueText(item.changeRate, 'PERCENT')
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
    for (const item of report.groupPurchase) row(item.label, [
      valueText(item.previousAmount, 'CURRENCY'), valueText(item.currentAmount, 'CURRENCY'), valueText(item.changeRate, 'PERCENT')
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

export function dailyReportSvg(report: DailyReport) {
  const title = `${report.store.shortName || report.store.name} · 运营日报`;
  const width = 1100;
  const line = (value: string, x: number, y: number, size = 19, bold = false) =>
    `<text x="${x}" y="${y}" font-size="${size}" fill="#172b4d"${bold ? ' font-weight="700"' : ''}>${escapeXml(value)}</text>`;
  const headers = dailyIncomeLabels.map((label, index) => line(label, 146 + index * 132, 169, 20, true));
  const shifts = report.shifts.map((shift, index) => {
    const y = 223 + index * 48;
    return line(shift.label, 42, y, 20, true) + shift.amounts.map((amount, column) =>
      line(valueText(amount, 'CURRENCY'), 146 + column * 132, y)
    ).join('');
  });
  const visits = report.visits.map((visit, index) => {
    const x = 44 + index * (1000 / report.visits.length);
    return line(visit.label, x, 326) + line(valueText(visit.value, 'COUNT'), x, 366, 26, true);
  });
  const notes = report.notes.map((note, index) => line(note, 42, 420 + index * 28, 17));
  const height = 430 + report.notes.length * 28;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="Noto Sans CJK SC, sans-serif"><rect width="${width}" height="${height}" fill="#fff"/><rect x="27" y="116" width="1046" height="72" rx="8" fill="#eaf3ff"/>${line(title, 42, 53, 31, true)}${line(report.date, 42, 87)}${line('主营业务收入', 146, 139, 18, true)}${line('其他收入', 674, 139, 18, true)}${line('班次', 42, 169, 20, true)}${headers.join('')}${shifts.join('')}${visits.join('')}${notes.join('')}</svg>`;
}
