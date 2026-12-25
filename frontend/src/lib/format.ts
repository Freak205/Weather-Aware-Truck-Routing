const pad = (n: number) => String(n).padStart(2, '0');

/** Truncates, so a reading is never shown as reaching a threshold it is below. */
export function formatReading(value: number, decimals: number): string {
  const factor = 10 ** decimals;
  return (Math.floor(value * factor + 1e-6) / factor).toFixed(decimals);
}

export function formatMiles(miles: number): string {
  const digits = miles > 0 && miles < 100 ? 1 : 0;
  return `${miles.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })} mi`;
}

export function formatDuration(hours: number): string {
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return h === 0 ? `${m} min` : `${h} h ${pad(m)} min`;
}

/** Local-time display, e.g. "Sat, Dec 26, 8:00 AM". */
export function formatDateTime(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(new Date(iso));
}

export function nextFullHour(now: Date): Date {
  const next = new Date(now);
  next.setMinutes(0, 0, 0);
  next.setTime(next.getTime() + 3_600_000);
  return next;
}

/** Value for <input type="datetime-local"> in the browser's zone. */
export function toLocalInputValue(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** ISO 8601 with the local UTC offset, e.g. 2026-12-26T08:00:00-06:00. */
export function toIsoWithOffset(date: Date): string {
  return `${toLocalInputValue(date)}:${pad(date.getSeconds())}${formatOffset(date)}`;
}

export function formatOffset(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const abs = Math.abs(offset);
  return `${offset < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** e.g. "Central Standard Time (UTC-06:00)" for the zone in effect on that date. */
export function timeZoneLabel(date: Date): string {
  const name = new Intl.DateTimeFormat('en-US', { timeZoneName: 'long' })
    .formatToParts(date)
    .find((part) => part.type === 'timeZoneName')?.value;
  return `${name ?? 'Local time'} (UTC${formatOffset(date)})`;
}
