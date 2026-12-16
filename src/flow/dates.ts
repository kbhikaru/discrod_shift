/** 日本時間の今日 'YYYY-MM-DD' */
export function todayJst(now = Date.now()): string {
  return new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function nextMonth(date: string): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

export function prevMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${y}年${m}月`;
}

const WD = ['日', '月', '火', '水', '木', '金', '土'];

export function dateLabel(date: string): string {
  const [, m, d] = date.split('-').map(Number) as [number, number, number];
  const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
  return `${m}/${d}(${WD[wd]})`;
}

export function isMonth(s: string | null): s is string {
  return !!s && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

export type DailyAction = 'open' | 'remind' | 'deadline';

/** その日にやること（設定された日付から判定） */
export function dailyActions(
  day: number,
  s: { collectOpenDay: number; reminderDays: number[]; deadlineDay: number },
): DailyAction[] {
  const out: DailyAction[] = [];
  if (day === s.collectOpenDay) out.push('open');
  if (s.reminderDays.includes(day)) out.push('remind');
  if (day === s.deadlineDay) out.push('deadline');
  return out;
}

/** now より後の、いちばん近い 9:00 JST（= 0:00 UTC）のミリ秒 */
export function nextNineJst(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}
