import type { DateStr, Weekday } from './types.js';

/** 'HH:MM' → 分 */
export function toMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new Error(`時刻の形式が不正です: ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 分 → 'HH:MM' */
export function formatMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function parse(date: DateStr): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

function format(d: Date): DateStr {
  return d.toISOString().slice(0, 10);
}

export function addDays(date: DateStr, n: number): DateStr {
  const d = parse(date);
  d.setUTCDate(d.getUTCDate() + n);
  return format(d);
}

export function weekdayOf(date: DateStr): Weekday {
  return parse(date).getUTCDay() as Weekday;
}

/** その日が属する週の開始日 */
export function weekStartOf(date: DateStr, weekStartsOn: Weekday): DateStr {
  const diff = (weekdayOf(date) - weekStartsOn + 7) % 7;
  return addDays(date, -diff);
}

/** 'YYYY-MM' の全日付 */
export function datesInMonth(month: string): DateStr[] {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}
