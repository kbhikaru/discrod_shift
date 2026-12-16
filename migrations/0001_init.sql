-- スタッフマスタ（管理画面からオーナーが追加・編集・退職処理する）
CREATE TABLE staff (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  discord_user_id       TEXT UNIQUE,
  square_team_member_id TEXT,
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

-- まだスタッフ登録されていない人が /シフト提出 を使ったときに記録し、管理画面で登録できるようにする
CREATE TABLE pending_members (
  discord_user_id TEXT PRIMARY KEY,
  display_name    TEXT NOT NULL,
  requested_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 店舗・運用ルール（値は JSON。未設定のキーはコード側の初期値を使う。src/settings.ts 参照）
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE closed_dates (
  date TEXT PRIMARY KEY,
  note TEXT
);

-- 月ごとの募集: collecting（受付中）→ drafted（案あり）→ published（確定）
CREATE TABLE schedule_periods (
  month      TEXT PRIMARY KEY, -- 'YYYY-MM'
  status     TEXT NOT NULL CHECK (status IN ('collecting', 'drafted', 'published')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 提出状況（未提出者へのリマインドに使う）
CREATE TABLE submissions (
  month        TEXT NOT NULL,
  staff_id     TEXT NOT NULL REFERENCES staff(id),
  submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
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

-- シフト（案・確定とも）。staff_id が NULL = 店主
CREATE TABLE shifts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  month           TEXT NOT NULL,
  date            TEXT NOT NULL,
  staff_id        TEXT REFERENCES staff(id),
  start_minutes   INTEGER NOT NULL,
  end_minutes     INTEGER NOT NULL,
  square_shift_id TEXT
);
CREATE INDEX shifts_month ON shifts (month, date);

-- 穴を「休みにする」と決めた時間帯
CREATE TABLE closures (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  month         TEXT NOT NULL,
  date          TEXT NOT NULL,
  start_minutes INTEGER NOT NULL,
  end_minutes   INTEGER NOT NULL
);
CREATE INDEX closures_month ON closures (month, date);
