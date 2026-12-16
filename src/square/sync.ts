import { formatMinutes } from '../scheduler/time.js';
import type { ScheduledShift, ShiftDetails, SquareApi, TeamMember } from './client.js';

/** Square に送るシフト1件 */
export interface SyncShift {
  rowId: number;
  date: string;
  start: number;
  end: number;
  /** 表示用 */
  label: string;
  /** null = Square に登録しない（店主で、店主の連携をしていない等） */
  teamMemberId: string | null;
  squareShiftId: string | null;
  squareVersion: number | null;
}

export interface SyncResult {
  created: number;
  updated: number;
  deleted: number;
  published: number;
  /** Square に登録/更新できた行（DB に保存する） */
  refs: { rowId: number; squareShiftId: string; version: number }[];
  /** Square から削除し終えた ID */
  deletedIds: string[];
  warnings: string[];
}

export const NOTE = 'Discord シフトボットから登録';
const TWO_WEEKS_MS = 14 * 24 * 60 * 60 * 1000;

export function toRfc3339(date: string, minutes: number): string {
  // 24:00 などの日またぎは扱わない（営業時間内のシフトのみ）
  return `${date}T${formatMinutes(minutes)}:00+09:00`;
}

const sameTime = (a: string | undefined, b: string | undefined) => !!a && !!b && Date.parse(a) === Date.parse(b);

function sameDetails(a: ShiftDetails | undefined, b: ShiftDetails | undefined): boolean {
  if (!a || !b) return false;
  return (
    a.team_member_id === b.team_member_id &&
    a.job_id === b.job_id &&
    a.location_id === b.location_id &&
    sameTime(a.start_at, b.start_at) &&
    sameTime(a.end_at, b.end_at) &&
    !a.is_deleted === !b.is_deleted
  );
}

/** 公開リクエストを、開始〜終了が2週間以内・100件以内のまとまりに分ける */
export function chunkForPublish(items: { id: string; version: number; startAt: string; endAt: string }[]) {
  const sorted = [...items].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const chunks: Record<string, number>[] = [];
  let cur: Record<string, number> = {};
  let first = 0;
  let count = 0;
  for (const it of sorted) {
    const s = Date.parse(it.startAt);
    const e = Date.parse(it.endAt);
    if (count > 0 && (e - first > TWO_WEEKS_MS || count >= 100)) {
      chunks.push(cur);
      cur = {};
      count = 0;
    }
    if (count === 0) first = s;
    cur[it.id] = it.version;
    count++;
  }
  if (count) chunks.push(cur);
  return chunks;
}

/**
 * シフト表の内容を Square に反映して公開する。
 * - 未登録のシフトは作成、内容が変わったものは更新、削除済みのものは Square からも削除する
 * - Square 側で直接変更されたシフト（バージョンが変わっている）は上書きしない
 * - 途中で失敗しても、それまでの結果（refs / deletedIds）は返すので、やり直しても二重登録にならない
 */
export async function syncToSquare(p: {
  api: SquareApi;
  locationId: string;
  shifts: SyncShift[];
  deletions: string[];
  members: TeamMember[];
}): Promise<SyncResult & { error?: string }> {
  const { api, locationId } = p;
  const jobOf = new Map(p.members.map((m) => [m.id, m.jobId]));
  const result: SyncResult = { created: 0, updated: 0, deleted: 0, published: 0, refs: [], deletedIds: [], warnings: [] };
  const toPublish: { id: string; version: number; startAt: string; endAt: string; rowId?: number; deleting?: boolean }[] = [];

  try {
    // 1) 削除
    for (const id of p.deletions) {
      const cur = await api.getShift(id);
      if (!cur) {
        result.deletedIds.push(id);
        continue;
      }
      const d = cur.draft_shift_details;
      const updated = d.is_deleted ? cur : await api.updateShift(id, cur.version, { is_deleted: true });
      // 削除は「is_deleted を立てて公開」で確定する
      toPublish.push({ id, version: updated.version, startAt: d.start_at, endAt: d.end_at, deleting: true });
    }

    // 2) 作成・更新
    for (const s of p.shifts) {
      if (!s.teamMemberId) continue;
      const jobId = jobOf.get(s.teamMemberId);
      if (!jobId) {
        result.warnings.push(`${s.label}: Square のチームメンバーに職種（ジョブ）が設定されていないため登録できませんでした`);
        continue;
      }
      const want: ShiftDetails = {
        team_member_id: s.teamMemberId,
        location_id: locationId,
        job_id: jobId,
        start_at: toRfc3339(s.date, s.start),
        end_at: toRfc3339(s.date, s.end),
        notes: NOTE,
      };

      let cur: ScheduledShift | null = s.squareShiftId ? await api.getShift(s.squareShiftId) : null;
      if (s.squareShiftId && cur && cur.version !== s.squareVersion) {
        result.warnings.push(`${s.label}: Square で直接変更されているため上書きしませんでした`);
        result.refs.push({ rowId: s.rowId, squareShiftId: cur.id, version: s.squareVersion ?? cur.version });
        continue;
      }
      if (!cur || cur.draft_shift_details.is_deleted) {
        // 未登録（または Square 側で消えていた）→ 作成
        const key = `ds-${s.rowId}-${s.date}-${s.start}-${s.end}-${s.teamMemberId}`.slice(0, 128);
        cur = await api.createShift(key, want);
        result.created++;
      } else if (!sameDetails(cur.draft_shift_details, want)) {
        cur = await api.updateShift(cur.id, cur.version, want);
        result.updated++;
      }
      result.refs.push({ rowId: s.rowId, squareShiftId: cur.id, version: cur.version });
      if (!sameDetails(cur.draft_shift_details, cur.published_shift_details)) {
        toPublish.push({ id: cur.id, version: cur.version, startAt: want.start_at, endAt: want.end_at, rowId: s.rowId });
      }
    }

    // 3) 公開（2週間ごと）
    for (const chunk of chunkForPublish(toPublish)) {
      const published = await api.bulkPublish(chunk);
      for (const id of Object.keys(chunk)) {
        const item = toPublish.find((t) => t.id === id)!;
        if (item.deleting) {
          result.deletedIds.push(id);
          result.deleted++;
        } else {
          result.published++;
          const ref = result.refs.find((r) => r.squareShiftId === id);
          if (ref && published[id] !== undefined) ref.version = published[id]!;
        }
      }
    }
  } catch (e) {
    return { ...result, error: (e as Error).message };
  }
  return result;
}
