import { describe, expect, it } from 'vitest';
import type { ScheduledShift, ShiftDetails, SquareApi, TeamMember } from '../src/square/client.js';
import { chunkForPublish, syncToSquare, toRfc3339, type SyncShift } from '../src/square/sync.js';

/** Square の挙動をまねた偽物（2週間制限・バージョン確認つき） */
class FakeSquare implements SquareApi {
  shifts = new Map<string, ScheduledShift>();
  seq = 0;
  keys = new Map<string, string>();
  publishCalls: Record<string, number>[] = [];
  failPublish = false;

  async getShift(id: string) {
    const s = this.shifts.get(id);
    return s ? structuredClone(s) : null;
  }
  async createShift(key: string, details: ShiftDetails) {
    const existing = this.keys.get(key);
    if (existing) return structuredClone(this.shifts.get(existing)!);
    const id = `SQ${++this.seq}`;
    this.keys.set(key, id);
    this.shifts.set(id, { id, version: 1, draft_shift_details: { ...details } });
    return structuredClone(this.shifts.get(id)!);
  }
  async updateShift(id: string, version: number, details: Partial<ShiftDetails>) {
    const s = this.shifts.get(id)!;
    if (s.version !== version) throw new Error('version mismatch');
    s.draft_shift_details = { ...s.draft_shift_details, ...details };
    s.version++;
    return structuredClone(s);
  }
  async bulkPublish(versions: Record<string, number>) {
    if (this.failPublish) throw new Error('boom');
    const ids = Object.keys(versions);
    const starts = ids.map((id) => Date.parse(this.shifts.get(id)!.draft_shift_details.start_at));
    const ends = ids.map((id) => Date.parse(this.shifts.get(id)!.draft_shift_details.end_at));
    if (Math.max(...ends) - Math.min(...starts) > 14 * 86400_000) throw new Error('over two weeks');
    if (ids.length > 100) throw new Error('over 100');
    this.publishCalls.push(versions);
    const out: Record<string, number> = {};
    for (const id of ids) {
      const s = this.shifts.get(id)!;
      if (s.version !== versions[id]) throw new Error('version mismatch');
      if (s.draft_shift_details.is_deleted) {
        this.shifts.delete(id);
        continue;
      }
      s.published_shift_details = { ...s.draft_shift_details };
      s.version++;
      out[id] = s.version;
    }
    return out;
  }
  async listTeamMembers(): Promise<TeamMember[]> {
    return MEMBERS;
  }
}

const MEMBERS: TeamMember[] = [
  { id: 'TM_A', name: 'A', isOwner: false, jobId: 'JOB_BARISTA' },
  { id: 'TM_OWNER', name: 'Owner', isOwner: true, jobId: 'JOB_OWNER' },
  { id: 'TM_NOJOB', name: 'X', isOwner: false, jobId: null },
];

const shift = (rowId: number, date: string, extra: Partial<SyncShift> = {}): SyncShift => ({
  rowId,
  date,
  start: 660,
  end: 1140,
  label: `${date} A`,
  teamMemberId: 'TM_A',
  squareShiftId: null,
  squareVersion: null,
  ...extra,
});

/** 前回の結果を次回の入力に反映する（DB 保存のかわり） */
function apply(shifts: SyncShift[], refs: { rowId: number; squareShiftId: string; version: number }[]) {
  return shifts.map((s) => {
    const r = refs.find((x) => x.rowId === s.rowId);
    return r ? { ...s, squareShiftId: r.squareShiftId, squareVersion: r.version } : s;
  });
}

const month = Array.from({ length: 31 }, (_, i) => shift(i + 1, `2027-01-${String(i + 1).padStart(2, '0')}`));

describe('Square への反映', () => {
  it('1か月分を作成し、2週間ごとに分けて公開する', async () => {
    const sq = new FakeSquare();
    const r = await syncToSquare({ api: sq, locationId: 'LOC', shifts: month, deletions: [], members: MEMBERS });
    expect(r.error).toBeUndefined();
    expect(r.created).toBe(31);
    expect(r.published).toBe(31);
    expect(sq.publishCalls.length).toBeGreaterThanOrEqual(3);
    const s = [...sq.shifts.values()][0]!;
    expect(s.published_shift_details).toMatchObject({
      team_member_id: 'TM_A',
      location_id: 'LOC',
      job_id: 'JOB_BARISTA',
      start_at: '2027-01-01T11:00:00+09:00',
      end_at: '2027-01-01T19:00:00+09:00',
    });
  });

  it('2回目は変更がなければ何もしない', async () => {
    const sq = new FakeSquare();
    const r1 = await syncToSquare({ api: sq, locationId: 'LOC', shifts: month, deletions: [], members: MEMBERS });
    const r2 = await syncToSquare({ api: sq, locationId: 'LOC', shifts: apply(month, r1.refs), deletions: [], members: MEMBERS });
    expect(r2).toMatchObject({ created: 0, updated: 0, published: 0, warnings: [] });
  });

  it('確定後の手直し（時間変更・削除）を反映する', async () => {
    const sq = new FakeSquare();
    const r1 = await syncToSquare({ api: sq, locationId: 'LOC', shifts: month.slice(0, 3), deletions: [], members: MEMBERS });
    const linked = apply(month.slice(0, 3), r1.refs);
    const removed = linked[2]!.squareShiftId!;
    const edited = [{ ...linked[0]!, end: 1020 }, linked[1]!];
    const r2 = await syncToSquare({ api: sq, locationId: 'LOC', shifts: edited, deletions: [removed], members: MEMBERS });
    expect(r2).toMatchObject({ created: 0, updated: 1, deleted: 1, published: 1 });
    expect(r2.deletedIds).toEqual([removed]);
    expect(sq.shifts.has(removed)).toBe(false);
    expect(sq.shifts.get(linked[0]!.squareShiftId!)!.published_shift_details!.end_at).toBe('2027-01-01T17:00:00+09:00');
  });

  it('Square で直接変更されたシフトは上書きしない', async () => {
    const sq = new FakeSquare();
    const r1 = await syncToSquare({ api: sq, locationId: 'LOC', shifts: month.slice(0, 1), deletions: [], members: MEMBERS });
    const linked = apply(month.slice(0, 1), r1.refs);
    const id = linked[0]!.squareShiftId!;
    await sq.updateShift(id, sq.shifts.get(id)!.version, { start_at: toRfc3339('2027-01-01', 720) }); // 店主が Square で変更
    const r2 = await syncToSquare({ api: sq, locationId: 'LOC', shifts: [{ ...linked[0]!, end: 1080 }], deletions: [], members: MEMBERS });
    expect(r2.updated).toBe(0);
    expect(r2.warnings[0]).toContain('Square で直接変更');
    expect(sq.shifts.get(id)!.draft_shift_details.start_at).toBe('2027-01-01T12:00:00+09:00');
  });

  it('連携していない人・職種のない人は飛ばして注意を返す', async () => {
    const sq = new FakeSquare();
    const r = await syncToSquare({
      api: sq,
      locationId: 'LOC',
      shifts: [shift(1, '2027-01-01', { teamMemberId: null }), shift(2, '2027-01-02', { teamMemberId: 'TM_NOJOB' })],
      deletions: [],
      members: MEMBERS,
    });
    expect(r.created).toBe(0);
    expect(r.warnings).toHaveLength(1);
  });

  it('公開で失敗しても、作成済みの分は返すので、やり直しで二重登録しない', async () => {
    const sq = new FakeSquare();
    sq.failPublish = true;
    const r1 = await syncToSquare({ api: sq, locationId: 'LOC', shifts: month.slice(0, 5), deletions: [], members: MEMBERS });
    expect(r1.error).toBeDefined();
    expect(r1.refs).toHaveLength(5);
    sq.failPublish = false;
    const r2 = await syncToSquare({ api: sq, locationId: 'LOC', shifts: apply(month.slice(0, 5), r1.refs), deletions: [], members: MEMBERS });
    expect(r2.error).toBeUndefined();
    expect(r2.created).toBe(0);
    expect(r2.published).toBe(5);
    expect(sq.shifts.size).toBe(5);
  });

  it('Square 側ですでに消えていた削除予定は、そのまま完了扱い', async () => {
    const r = await syncToSquare({ api: new FakeSquare(), locationId: 'LOC', shifts: [], deletions: ['GONE'], members: MEMBERS });
    expect(r.deletedIds).toEqual(['GONE']);
  });
});

describe('公開のまとまり', () => {
  it('開始から終了まで2週間以内に収める', () => {
    const items = Array.from({ length: 31 }, (_, i) => {
      const d = `2027-01-${String(i + 1).padStart(2, '0')}`;
      return { id: d, version: 1, startAt: toRfc3339(d, 660), endAt: toRfc3339(d, 1140) };
    });
    const chunks = chunkForPublish(items);
    for (const c of chunks) {
      const ds = Object.keys(c).sort();
      expect(Date.parse(toRfc3339(ds[ds.length - 1]!, 1140)) - Date.parse(toRfc3339(ds[0]!, 660))).toBeLessThanOrEqual(14 * 86400_000);
    }
    expect(chunks.reduce((a, c) => a + Object.keys(c).length, 0)).toBe(31);
  });
});
