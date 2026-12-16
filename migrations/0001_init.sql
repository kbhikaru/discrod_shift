-- スタッフマスタ（管理画面からオーナーが追加・編集・退職処理する）
CREATE TABLE staff (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  discord_user_id       TEXT UNIQUE,
  square_team_member_id TEXT UNIQUE,
  role                  TEXT NOT NULL CHECK (role IN ('main', 'sub')),
  priority              INTEGER NOT NULL DEFAULT 1,
  active                INTEGER NOT NULL DEFAULT 1,
  weekly_max_hours      REAL,
  weekly_min_hours      REAL,
  max_days_per_week     INTEGER,
  max_consecutive_days  INTEGER,
  hourly_wage           INTEGER,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 店舗・運用ルール（すべて管理画面から変更できる。値は JSON）
--   collect_open_day      募集開始日（例: 15）
--   reminder_days         リマインド日（例: [20, 23]）
--   deadline_day          締切日（例: 25）
--   business_hours        曜日ごとの営業時間
--   handover_points       引き継ぎの標準時刻（例: ["13:00", "17:00"]）
--   solo_max_minutes      店主不在の日に1人で入れる最長（例: 360）
--   max_shift_minutes     店主がいる日の最長（例: 480）
--   min_shift_minutes     最短（例: 120）
--   week_starts_on        週の始まり（例: 1 = 月曜）
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE closed_dates (
  date TEXT PRIMARY KEY,
  note TEXT
);

-- 月ごとの募集（collecting → drafted → published）
CREATE TABLE schedule_periods (
  month      TEXT PRIMARY KEY, -- 'YYYY-MM'
  status     TEXT NOT NULL CHECK (status IN ('collecting', 'drafted', 'published')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 提出状況（未提出者へのリマインドに使う）
CREATE TABLE submissions (
  month        TEXT NOT NULL REFERENCES schedule_periods(month),
  staff_id     TEXT NOT NULL REFERENCES staff(id),
  submitted_at TEXT,
  PRIMARY KEY (month, staff_id)
);

-- 希望（行がない日 = 入れない）
CREATE TABLE availability (
  staff_id      TEXT NOT NULL REFERENCES staff(id),
  date          TEXT NOT NULL,
  start_minutes INTEGER NOT NULL,
  end_minutes   INTEGER NOT NULL,
  PRIMARY KEY (staff_id, date)
);

-- 店主が店にいない日（休憩を回せない日）
CREATE TABLE owner_away_dates (
  date TEXT PRIMARY KEY
);

-- シフト案（オーナーが Discord で手直しする。確定後は Square が正となる）
CREATE TABLE draft_shifts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  month         TEXT NOT NULL REFERENCES schedule_periods(month),
  date          TEXT NOT NULL,
  staff_id      TEXT REFERENCES staff(id), -- NULL = 店主が入る
  start_minutes INTEGER NOT NULL,
  end_minutes   INTEGER NOT NULL,
  square_shift_id TEXT
);
