-- Square に登録したシフトのバージョン（Square 側で直接変更されたかの判定に使う）
ALTER TABLE shifts ADD COLUMN square_version INTEGER;

-- 確定後に削除・作り直しされたシフト。次の Square 反映で Square からも削除する
CREATE TABLE square_deletions (
  square_shift_id TEXT PRIMARY KEY,
  month           TEXT NOT NULL,
  queued_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
