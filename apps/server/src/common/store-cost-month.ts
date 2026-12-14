const monthFormat = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit'
});

export const storeCostMonthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

export function currentStoreCostMonth(now = new Date()) {
  const parts = monthFormat.formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  return `${year}-${month}`;
}

export function storeCostMonthStart(month: string) {
  // Prisma DATE columns represent a calendar date at UTC midnight.
  return new Date(`${month}-01T00:00:00.000Z`);
}

export function activeStoreCostWindow(monthStart: Date, monthEnd: Date) {
  return {
    enabled: true,
    deletedAt: null,
    effectiveFrom: { lt: monthEnd },
    OR: [{ effectiveTo: null }, { effectiveTo: { gte: monthStart } }]
  };
}
