export const VISIT_TIME_ZONE = 'Asia/Shanghai';
export const VISIT_WINDOW_MINUTES = 10;
export const VISIT_WINDOW_MS = VISIT_WINDOW_MINUTES * 60 * 1000;

const visitDayFormatter = new Intl.DateTimeFormat('en', {
  timeZone: VISIT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function visitDay(timestamp = Date.now()): string {
  const parts = visitDayFormatter.formatToParts(timestamp);
  const year = parts.find(part => part.type === 'year')?.value;
  const month = parts.find(part => part.type === 'month')?.value;
  const day = parts.find(part => part.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

export function shiftVisitDay(day: string, offset: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
