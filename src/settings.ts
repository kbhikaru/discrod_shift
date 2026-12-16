import { toMinutes } from './scheduler/time.js';
import type { StoreSettings, TimeRange, Weekday } from './scheduler/types.js';

/** 管理画面で変更できる運用ルール。D1 の settings テーブルに JSON で保存する。 */
export interface AppSettings {
  /** 翌月分の募集を始める日（毎月） */
  collectOpenDay: number;
  /** 未提出者に DM する日（毎月） */
  reminderDays: number[];
  /** 締切日（毎月）。この日の処理でシフト案を作る */
  deadlineDay: number;
  /** 曜日ごとの営業時間 'HH:MM-HH:MM'、null = 定休。添字 0 = 日曜 */
  businessHours: (string | null)[];
  handoverPoints: string[];
  soloMaxHours: number;
  maxShiftHours: number;
  minShiftHours: number;
  weekStartsOn: Weekday;
  /** 店主のシフトも Square に登録する場合の、店主の Square チームメンバー ID（null = 登録しない） */
  squareOwnerTeamMemberId: string | null;
}

export const DEFAULT_SETTINGS: AppSettings = {
  collectOpenDay: 15,
  reminderDays: [20, 23],
  deadlineDay: 25,
  businessHours: Array(7).fill('11:00-19:00'),
  handoverPoints: ['13:00', '17:00'],
  soloMaxHours: 6,
  maxShiftHours: 8,
  minShiftHours: 2,
  weekStartsOn: 1,
  squareOwnerTeamMemberId: null,
};

export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[];

export async function loadSettings(db: D1Database): Promise<AppSettings> {
  const { results } = await db.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const out: AppSettings = structuredClone(DEFAULT_SETTINGS);
  for (const row of results) {
    if ((SETTING_KEYS as string[]).includes(row.key)) {
      (out as unknown as Record<string, unknown>)[row.key] = JSON.parse(row.value);
    }
  }
  return out;
}

export async function saveSettings(db: D1Database, s: AppSettings): Promise<void> {
  validateSettings(s);
  await db.batch(
    SETTING_KEYS.map((k) =>
      db
        .prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        )
        .bind(k, JSON.stringify(s[k])),
    ),
  );
}

export function parseRange(s: string): TimeRange {
  const [a, b] = s.split('-');
  if (!a || !b) throw new Error(`営業時間の形式が不正です: ${s}`);
  const r = { start: toMinutes(a.trim()), end: toMinutes(b.trim()) };
  if (r.end <= r.start) throw new Error(`営業時間の終わりが始まりより前です: ${s}`);
  return r;
}

export function validateSettings(s: AppSettings): void {
  const day = (n: number, label: string) => {
    if (!Number.isInteger(n) || n < 1 || n > 28) throw new Error(`${label}は1〜28日で指定してください`);
  };
  day(s.collectOpenDay, '募集開始日');
  day(s.deadlineDay, '締切日');
  s.reminderDays.forEach((d) => day(d, 'リマインド日'));
  if (s.deadlineDay <= s.collectOpenDay) throw new Error('締切日は募集開始日より後にしてください');
  if (s.businessHours.length !== 7) throw new Error('営業時間は7曜日分必要です');
  s.businessHours.forEach((h) => h && parseRange(h));
  s.handoverPoints.forEach(toMinutes);
  if (!(s.minShiftHours > 0 && s.minShiftHours <= s.soloMaxHours && s.soloMaxHours <= s.maxShiftHours)) {
    throw new Error('時間の設定は「最短 ≦ 店主不在日の最長 ≦ 店主がいる日の最長」にしてください');
  }
  if (s.squareOwnerTeamMemberId !== null && typeof s.squareOwnerTeamMemberId !== 'string') {
    throw new Error('店主の Square チームメンバーの指定が正しくありません');
  }
}

export function toStoreSettings(s: AppSettings, closedDates: string[]): StoreSettings {
  const businessHours = Object.fromEntries(
    s.businessHours.map((h, i) => [i, h ? parseRange(h) : null]),
  ) as Record<Weekday, TimeRange | null>;
  return {
    businessHours,
    closedDates,
    handoverPoints: s.handoverPoints.map(toMinutes),
    soloMaxMinutes: s.soloMaxHours * 60,
    maxShiftMinutes: s.maxShiftHours * 60,
    minShiftMinutes: s.minShiftHours * 60,
    weekStartsOn: s.weekStartsOn,
  };
}
