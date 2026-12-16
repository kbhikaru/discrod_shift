/** 日付は 'YYYY-MM-DD'（店舗のタイムゾーン）、時刻は 0:00 からの分。 */
export type DateStr = string;

export interface TimeRange {
  start: number;
  end: number;
}

/** メイン: 優先して配置 / サブ: メインの空きを埋める */
export type Role = 'main' | 'sub';

/** スタッフマスタ。管理画面からオーナーが編集する。 */
export interface Staff {
  id: string;
  name: string;
  role: Role;
  /** 小さいほど優先（同じ役割の中での順番） */
  priority: number;
  active: boolean;
  /** 週の上限時間（未設定なら上限なし） */
  weeklyMaxHours?: number;
  /** 週の目標下限時間（未設定なら目標なし）。届かない週は警告を出す */
  weeklyMinHours?: number;
  /** 週の最大出勤日数 */
  maxDaysPerWeek?: number;
  /** 最大連勤日数 */
  maxConsecutiveDays?: number;
  /** 時給（円）。人件費の見込みに使う */
  hourlyWage?: number;
}

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = 日曜

/** 店舗・運用ルールマスタ。すべて管理画面から変更できる前提。 */
export interface StoreSettings {
  /** 曜日ごとの営業時間（null = 定休） */
  businessHours: Record<Weekday, TimeRange | null>;
  /** 臨時休業日 */
  closedDates: DateStr[];
  /** 引き継ぎの標準時刻（例: 13:00, 17:00） */
  handoverPoints: number[];
  /** 店主が店にいない日（休憩を回せない日）に1人で入れる最長時間 */
  soloMaxMinutes: number;
  /** 店主が店にいる日（休憩を回せる日）の1シフトの最長時間 */
  maxShiftMinutes: number;
  /** 1シフトの最短時間 */
  minShiftMinutes: number;
  /** 週の始まり（0 = 日曜, 1 = 月曜） */
  weekStartsOn: Weekday;
}

export interface Assignment {
  date: DateStr;
  staffId: string;
  start: number;
  end: number;
}

export interface ScheduleInput {
  /** 'YYYY-MM' */
  month: string;
  staff: Staff[];
  /** staffId → date → 入れる時間帯。エントリなし = 入れない（×） */
  availability: Record<string, Record<DateStr, TimeRange>>;
  /** 店主が仕事などで店にいない日 */
  ownerAwayDates: DateStr[];
  settings: StoreSettings;
  /** 前月末など、対象月より前の確定シフト（連勤・週時間の計算用） */
  priorAssignments?: Assignment[];
}

export type GapOption = 'owner' | 'close';

export interface GapCandidate {
  staffId: string;
  /** 打診するときの理由（例: 「13:00まで入れる」「週の上限に達している」） */
  note: string;
}

export interface Gap {
  date: DateStr;
  start: number;
  end: number;
  /** オーナーが選ぶ選択肢: 店主が入る / 休みにする */
  options: GapOption[];
  /** 参考: 頼めば入れるかもしれない人 */
  candidates: GapCandidate[];
}

export interface StaffSummary {
  staffId: string;
  totalMinutes: number;
  days: number;
  /** 週の開始日 → 分 */
  weeklyMinutes: Record<DateStr, number>;
  estimatedWage: number | null;
}

export interface Warning {
  staffId: string;
  weekStart: DateStr;
  message: string;
}

export interface ScheduleResult {
  assignments: Assignment[];
  gaps: Gap[];
  summaries: StaffSummary[];
  warnings: Warning[];
}
