import { datesInMonth, formatMinutes, weekdayOf } from '../scheduler/time.js';
import type { StoreSettings, TimeRange } from '../scheduler/types.js';

interface Interval {
  date: string;
  start: number;
  end: number;
}

/** 営業時間から、シフトと「休みにする」で埋まっていない時間帯を求める */
export function findOpenGaps(
  month: string,
  settings: StoreSettings,
  shifts: Interval[],
  closures: Interval[],
): Interval[] {
  const closed = new Set(settings.closedDates);
  const gaps: Interval[] = [];
  for (const date of datesInMonth(month)) {
    const hours = settings.businessHours[weekdayOf(date)];
    if (!hours || closed.has(date)) continue;
    const covered = [...shifts, ...closures]
      .filter((x) => x.date === date)
      .map((x) => ({ start: Math.max(x.start, hours.start), end: Math.min(x.end, hours.end) }))
      .filter((x) => x.end > x.start)
      .sort((a, b) => a.start - b.start);
    let cursor = hours.start;
    for (const c of covered) {
      if (c.start > cursor) gaps.push({ date, start: cursor, end: c.start });
      cursor = Math.max(cursor, c.end);
    }
    if (cursor < hours.end) gaps.push({ date, start: cursor, end: hours.end });
  }
  return gaps;
}

/** 穴の時間帯と重なる希望を出している人（参考表示用） */
export function gapCandidates(
  gap: Interval,
  availability: Record<string, Record<string, TimeRange>>,
  staffNames: Map<string, string>,
  assignedToday: Set<string>,
): string[] {
  const out: string[] = [];
  for (const [staffId, byDate] of Object.entries(availability)) {
    const name = staffNames.get(staffId);
    const av = byDate[gap.date];
    if (!name || !av || av.end <= gap.start || av.start >= gap.end) continue;
    let note = `${name}（${formatMinutes(av.start)}–${formatMinutes(av.end)} 可`;
    if (assignedToday.has(staffId)) note += '・この日は別の時間に配置済み';
    out.push(`${note}）`);
  }
  return out;
}
