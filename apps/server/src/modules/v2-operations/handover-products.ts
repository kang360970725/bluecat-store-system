import type { DailyReport } from './management-report-image';

// A late morning shift is picked up on the next sync, even after a restart.
// Use the same key across processes and never enqueue all missed attempts.
export function handoverAttempt(now: Date, day: string, closed: Date) {
  const midnight = Date.parse(day + 'T00:00:00+08:00');
  const minute = (+now - midnight) / 60000;
  const handover = (+closed - midnight) / 60000;
  if (!Number.isFinite(minute + handover)) return null;
  if (handover < 360 || handover >= 720 || minute < handover || minute >= 720) return null;
  const elapsed = minute - handover;
  return [0, 20, 60, 120, 165].filter(offset => offset <= elapsed && handover + offset < 720).at(-1) ?? null;
}

export function pendingProducts(report: DailyReport) {
  return report.shifts.some(shift => !shift.handedOverAt || shift.amounts[2] == null || shift.amounts[3] == null);
}

export function fillMissingProducts(saved: DailyReport, fresh: DailyReport, changeFilter = false) {
  const view = structuredClone(saved);
  for (const row of view.shifts) {
    const next = fresh.shifts.find(item => item.label === row.label);
    if (changeFilter && row.handedOverAt) {
      const same = next?.handedOverAt === row.handedOverAt ? next : null;
      row.productSales = same?.productSales ?? null;
      for (const i of [2, 3, 5, 6]) row.amounts[i] = same?.amounts[i] ?? null;
      if (!same) view.notes.push('交班时间与原日报不一致，商品收入待核。');
      continue;
    }
    if (!next?.handedOverAt) continue;
    if (!row.handedOverAt) {
      Object.assign(row, structuredClone(next));
      continue;
    }
    if (row.handedOverAt !== next.handedOverAt || next.amounts[2] == null || next.amounts[3] == null) continue;
    if (row.amounts[2] == null || row.amounts[3] == null) {
      row.productSales = next.productSales;
      for (const i of [2, 3, 5, 6]) row.amounts[i] ??= next.amounts[i];
    }
  }
  view.notes = view.notes.filter(note => !note.startsWith('商品明细待核') && !note.startsWith('商品收入已按'));
  for (const note of fresh.notes) {
    if (note.startsWith('商品收入已按')) view.notes.push(note);
    if (note.startsWith('商品明细待核') && view.shifts.some(shift =>
      note.includes('（' + shift.label + '）') && (shift.amounts[2] == null || shift.amounts[3] == null)))
      view.notes.push(note);
  }
  if (!changeFilter && !pendingProducts(view)) {
    view.notes.push('缺失的班次或商品分类已按后续核实数据补充展示，原始日报保留。');
  }
  return view;
}
