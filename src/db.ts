import { datesInMonth } from './scheduler/time.js';
import type { Assignment, Role, Staff, TimeRange } from './scheduler/types.js';

export interface StaffRow extends Staff {
  discordUserId: string | null;
  squareTeamMemberId: string | null;
}

interface StaffDbRow {
  id: string;
  name: string;
  discord_user_id: string | null;
  square_team_member_id: string | null;
  role: Role;
  priority: number;
  active: number;
  weekly_max_hours: number | null;
  weekly_min_hours: number | null;
  max_days_per_week: number | null;
  max_consecutive_days: number | null;
  hourly_wage: number | null;
}

const opt = <T>(v: T | null): T | undefined => (v === null ? undefined : v);

function toStaff(r: StaffDbRow): StaffRow {
  return {
    id: r.id,
    name: r.name,
    discordUserId: r.discord_user_id,
    squareTeamMemberId: r.square_team_member_id,
    role: r.role,
    priority: r.priority,
    active: r.active === 1,
    weeklyMaxHours: opt(r.weekly_max_hours),
    weeklyMinHours: opt(r.weekly_min_hours),
    maxDaysPerWeek: opt(r.max_days_per_week),
    maxConsecutiveDays: opt(r.max_consecutive_days),
    hourlyWage: opt(r.hourly_wage),
  };
}

export async function listStaff(db: D1Database, onlyActive = false): Promise<StaffRow[]> {
  const sql = `SELECT * FROM staff ${onlyActive ? 'WHERE active = 1' : ''} ORDER BY active DESC, role, priority, name`;
  const { results } = await db.prepare(sql).all<StaffDbRow>();
  return results.map(toStaff);
}

export async function getStaff(db: D1Database, id: string): Promise<StaffRow | null> {
  const r = await db.prepare('SELECT * FROM staff WHERE id = ?').bind(id).first<StaffDbRow>();
  return r ? toStaff(r) : null;
}

export async function findStaffByDiscord(db: D1Database, discordUserId: string): Promise<StaffRow | null> {
  const r = await db.prepare('SELECT * FROM staff WHERE discord_user_id = ?').bind(discordUserId).first<StaffDbRow>();
  return r ? toStaff(r) : null;
}

export async function upsertStaff(db: D1Database, s: StaffRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO staff (id, name, discord_user_id, square_team_member_id, role, priority, active,
         weekly_max_hours, weekly_min_hours, max_days_per_week, max_consecutive_days, hourly_wage)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name, discord_user_id = excluded.discord_user_id,
         square_team_member_id = excluded.square_team_member_id, role = excluded.role,
         priority = excluded.priority, active = excluded.active,
         weekly_max_hours = excluded.weekly_max_hours, weekly_min_hours = excluded.weekly_min_hours,
         max_days_per_week = excluded.max_days_per_week, max_consecutive_days = excluded.max_consecutive_days,
         hourly_wage = excluded.hourly_wage, updated_at = datetime('now')`,
    )
    .bind(
      s.id,
      s.name,
      s.discordUserId,
      s.squareTeamMemberId,
      s.role,
      s.priority,
      s.active ? 1 : 0,
      s.weeklyMaxHours ?? null,
      s.weeklyMinHours ?? null,
      s.maxDaysPerWeek ?? null,
      s.maxConsecutiveDays ?? null,
      s.hourlyWage ?? null,
    )
    .run();
  if (s.discordUserId) {
    await db.prepare('DELETE FROM pending_members WHERE discord_user_id = ?').bind(s.discordUserId).run();
  }
}

export interface PendingMember {
  discordUserId: string;
  displayName: string;
}

export async function addPendingMember(db: D1Database, p: PendingMember): Promise<void> {
  await db
    .prepare(
      `INSERT INTO pending_members (discord_user_id, display_name) VALUES (?, ?)
       ON CONFLICT(discord_user_id) DO UPDATE SET display_name = excluded.display_name`,
    )
    .bind(p.discordUserId, p.displayName)
    .run();
}

export async function listPendingMembers(db: D1Database): Promise<PendingMember[]> {
  const { results } = await db
    .prepare('SELECT discord_user_id, display_name FROM pending_members ORDER BY requested_at')
    .all<{ discord_user_id: string; display_name: string }>();
  return results.map((r) => ({ discordUserId: r.discord_user_id, displayName: r.display_name }));
}

export async function removePendingMember(db: D1Database, discordUserId: string): Promise<void> {
  await db.prepare('DELETE FROM pending_members WHERE discord_user_id = ?').bind(discordUserId).run();
}

// ---- 募集期間 ----

export type PeriodStatus = 'collecting' | 'drafted' | 'published';

export async function getPeriod(db: D1Database, month: string): Promise<PeriodStatus | null> {
  const r = await db.prepare('SELECT status FROM schedule_periods WHERE month = ?').bind(month).first<{ status: PeriodStatus }>();
  return r?.status ?? null;
}

export async function setPeriod(db: D1Database, month: string, status: PeriodStatus): Promise<void> {
  await db
    .prepare(
      `INSERT INTO schedule_periods (month, status) VALUES (?, ?)
       ON CONFLICT(month) DO UPDATE SET status = excluded.status, updated_at = datetime('now')`,
    )
    .bind(month, status)
    .run();
}

/** 受付中または案ありの、いちばん新しい月 */
export async function latestOpenPeriod(db: D1Database): Promise<{ month: string; status: PeriodStatus } | null> {
  return db
    .prepare(`SELECT month, status FROM schedule_periods WHERE status != 'published' ORDER BY month DESC LIMIT 1`)
    .first<{ month: string; status: PeriodStatus }>();
}

// ---- 希望 ----

const monthRange = (month: string) => {
  const d = datesInMonth(month);
  return [d[0]!, d[d.length - 1]!] as const;
};

export async function getAvailability(
  db: D1Database,
  month: string,
): Promise<Record<string, Record<string, TimeRange>>> {
  const [from, to] = monthRange(month);
  const { results } = await db
    .prepare('SELECT staff_id, date, start_minutes, end_minutes FROM availability WHERE date BETWEEN ? AND ?')
    .bind(from, to)
    .all<{ staff_id: string; date: string; start_minutes: number; end_minutes: number }>();
  const out: Record<string, Record<string, TimeRange>> = {};
  for (const r of results) (out[r.staff_id] ??= {})[r.date] = { start: r.start_minutes, end: r.end_minutes };
  return out;
}

/** その月の希望をまるごと置き換え、提出済みにする */
export async function saveAvailability(
  db: D1Database,
  staffId: string,
  month: string,
  entries: Record<string, TimeRange>,
): Promise<void> {
  const [from, to] = monthRange(month);
  await db.batch([
    db.prepare('DELETE FROM availability WHERE staff_id = ? AND date BETWEEN ? AND ?').bind(staffId, from, to),
    ...Object.entries(entries).map(([date, r]) =>
      db
        .prepare('INSERT INTO availability (staff_id, date, start_minutes, end_minutes) VALUES (?, ?, ?, ?)')
        .bind(staffId, date, r.start, r.end),
    ),
    db
      .prepare(
        `INSERT INTO submissions (month, staff_id) VALUES (?, ?)
         ON CONFLICT(month, staff_id) DO UPDATE SET submitted_at = datetime('now')`,
      )
      .bind(month, staffId),
  ]);
}

export async function submittedStaffIds(db: D1Database, month: string): Promise<Set<string>> {
  const { results } = await db
    .prepare('SELECT staff_id FROM submissions WHERE month = ?')
    .bind(month)
    .all<{ staff_id: string }>();
  return new Set(results.map((r) => r.staff_id));
}

// ---- 店主の不在日・休業日 ----

export async function getOwnerAwayDates(db: D1Database, month: string): Promise<string[]> {
  const [from, to] = monthRange(month);
  const { results } = await db
    .prepare('SELECT date FROM owner_away_dates WHERE date BETWEEN ? AND ? ORDER BY date')
    .bind(from, to)
    .all<{ date: string }>();
  return results.map((r) => r.date);
}

export async function saveOwnerAwayDates(db: D1Database, month: string, dates: string[]): Promise<void> {
  const [from, to] = monthRange(month);
  await db.batch([
    db.prepare('DELETE FROM owner_away_dates WHERE date BETWEEN ? AND ?').bind(from, to),
    ...dates.map((d) => db.prepare('INSERT INTO owner_away_dates (date) VALUES (?)').bind(d)),
  ]);
}

export async function listClosedDates(db: D1Database): Promise<{ date: string; note: string | null }[]> {
  const { results } = await db.prepare('SELECT date, note FROM closed_dates ORDER BY date').all<{
    date: string;
    note: string | null;
  }>();
  return results;
}

export async function addClosedDate(db: D1Database, date: string, note: string | null): Promise<void> {
  await db
    .prepare('INSERT INTO closed_dates (date, note) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET note = excluded.note')
    .bind(date, note)
    .run();
}

export async function removeClosedDate(db: D1Database, date: string): Promise<void> {
  await db.prepare('DELETE FROM closed_dates WHERE date = ?').bind(date).run();
}

// ---- シフト（staffId = null は店主） ----

export interface ShiftRow {
  id: number;
  date: string;
  staffId: string | null;
  start: number;
  end: number;
  squareShiftId: string | null;
  squareVersion: number | null;
}

export async function listShifts(db: D1Database, month: string): Promise<ShiftRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, date, staff_id, start_minutes, end_minutes, square_shift_id, square_version
       FROM shifts WHERE month = ? ORDER BY date, start_minutes`,
    )
    .bind(month)
    .all<{
      id: number;
      date: string;
      staff_id: string | null;
      start_minutes: number;
      end_minutes: number;
      square_shift_id: string | null;
      square_version: number | null;
    }>();
  return results.map((r) => ({
    id: r.id,
    date: r.date,
    staffId: r.staff_id,
    start: r.start_minutes,
    end: r.end_minutes,
    squareShiftId: r.square_shift_id,
    squareVersion: r.square_version,
  }));
}

export async function replaceShifts(db: D1Database, month: string, shifts: Assignment[]): Promise<void> {
  await db.batch([
    // Square に登録済みのシフトは、次の Square 反映で削除する
    db
      .prepare(
        `INSERT OR IGNORE INTO square_deletions (square_shift_id, month)
         SELECT square_shift_id, month FROM shifts WHERE month = ? AND square_shift_id IS NOT NULL`,
      )
      .bind(month),
    db.prepare('DELETE FROM shifts WHERE month = ?').bind(month),
    db.prepare('DELETE FROM closures WHERE month = ?').bind(month),
    ...shifts.map((s) =>
      db
        .prepare('INSERT INTO shifts (month, date, staff_id, start_minutes, end_minutes) VALUES (?, ?, ?, ?, ?)')
        .bind(month, s.date, s.staffId, s.start, s.end),
    ),
  ]);
}

export async function addShift(
  db: D1Database,
  month: string,
  s: { date: string; staffId: string | null; start: number; end: number },
): Promise<void> {
  await db
    .prepare('INSERT INTO shifts (month, date, staff_id, start_minutes, end_minutes) VALUES (?, ?, ?, ?, ?)')
    .bind(month, s.date, s.staffId, s.start, s.end)
    .run();
}

export async function updateShift(
  db: D1Database,
  id: number,
  s: { staffId: string | null; start: number; end: number },
): Promise<void> {
  await db
    .prepare('UPDATE shifts SET staff_id = ?, start_minutes = ?, end_minutes = ? WHERE id = ?')
    .bind(s.staffId, s.start, s.end, id)
    .run();
}

export async function deleteShift(db: D1Database, id: number): Promise<void> {
  await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO square_deletions (square_shift_id, month)
         SELECT square_shift_id, month FROM shifts WHERE id = ? AND square_shift_id IS NOT NULL`,
      )
      .bind(id),
    db.prepare('DELETE FROM shifts WHERE id = ?').bind(id),
  ]);
}

export async function setSquareRef(db: D1Database, id: number, squareShiftId: string, version: number): Promise<void> {
  await db
    .prepare('UPDATE shifts SET square_shift_id = ?, square_version = ? WHERE id = ?')
    .bind(squareShiftId, version, id)
    .run();
}

export async function listSquareDeletions(db: D1Database, month: string): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT square_shift_id FROM square_deletions WHERE month = ?')
    .bind(month)
    .all<{ square_shift_id: string }>();
  return results.map((r) => r.square_shift_id);
}

export async function clearSquareDeletion(db: D1Database, squareShiftId: string): Promise<void> {
  await db.prepare('DELETE FROM square_deletions WHERE square_shift_id = ?').bind(squareShiftId).run();
}

export interface ClosureRow {
  id: number;
  date: string;
  start: number;
  end: number;
}

export async function listClosures(db: D1Database, month: string): Promise<ClosureRow[]> {
  const { results } = await db
    .prepare('SELECT id, date, start_minutes, end_minutes FROM closures WHERE month = ? ORDER BY date, start_minutes')
    .bind(month)
    .all<{ id: number; date: string; start_minutes: number; end_minutes: number }>();
  return results.map((r) => ({ id: r.id, date: r.date, start: r.start_minutes, end: r.end_minutes }));
}

export async function addClosure(db: D1Database, month: string, c: Omit<ClosureRow, 'id'>): Promise<void> {
  await db
    .prepare('INSERT INTO closures (month, date, start_minutes, end_minutes) VALUES (?, ?, ?, ?)')
    .bind(month, c.date, c.start, c.end)
    .run();
}

export async function deleteClosure(db: D1Database, id: number): Promise<void> {
  await db.prepare('DELETE FROM closures WHERE id = ?').bind(id).run();
}
