import * as db from '../db.js';
import type { Env } from '../env.js';
import { dateLabel } from '../flow/dates.js';
import { formatMinutes } from '../scheduler/time.js';
import { loadSettings } from '../settings.js';
import { SquareClient, type TeamMember } from './client.js';
import { syncToSquare, type SyncResult } from './sync.js';

export function squareConfigured(env: Env): boolean {
  return !!env.SQUARE_ACCESS_TOKEN && !!env.SQUARE_LOCATION_ID;
}

function client(env: Env): SquareClient {
  return new SquareClient(env.SQUARE_ACCESS_TOKEN!, env.SQUARE_API_BASE || undefined);
}

/** 管理画面のプルダウン用。未設定・失敗時は空 */
export async function listSquareMembers(env: Env): Promise<TeamMember[]> {
  if (!squareConfigured(env)) return [];
  try {
    return await client(env).listTeamMembers();
  } catch (e) {
    console.error('Square team members', e);
    return [];
  }
}

export type MonthSyncResult = (SyncResult & { error?: string }) | { skipped: true };

/** その月のシフト表を Square に反映・公開し、結果を DB に保存する */
export async function syncMonthToSquare(env: Env, month: string): Promise<MonthSyncResult> {
  if (!squareConfigured(env)) return { skipped: true };
  const api = client(env);
  const [shifts, staff, settings, deletions, members] = await Promise.all([
    db.listShifts(env.DB, month),
    db.listStaff(env.DB),
    loadSettings(env.DB),
    db.listSquareDeletions(env.DB, month),
    api.listTeamMembers(),
  ]);
  const staffById = new Map(staff.map((s) => [s.id, s]));
  const warnings: string[] = [];
  const syncShifts = shifts.map((s) => {
    const st = s.staffId ? staffById.get(s.staffId) : null;
    const label = `${dateLabel(s.date)} ${st?.name ?? '店主'} ${formatMinutes(s.start)}–${formatMinutes(s.end)}`;
    const teamMemberId = s.staffId ? (st?.squareTeamMemberId ?? null) : settings.squareOwnerTeamMemberId;
    if (s.staffId && !teamMemberId) warnings.push(`${label}: Square のチームメンバーと連携していないため登録できませんでした（スタッフ画面で設定）`);
    return { rowId: s.id, date: s.date, start: s.start, end: s.end, label, teamMemberId, squareShiftId: s.squareShiftId, squareVersion: s.squareVersion };
  });

  const r = await syncToSquare({ api, locationId: env.SQUARE_LOCATION_ID!, shifts: syncShifts, deletions, members });
  for (const ref of r.refs) await db.setSquareRef(env.DB, ref.rowId, ref.squareShiftId, ref.version);
  for (const id of r.deletedIds) await db.clearSquareDeletion(env.DB, id);
  return { ...r, warnings: [...warnings, ...r.warnings] };
}
