import { addDays, datesInMonth, formatMinutes, weekdayOf, weekStartOf } from './time.js';
import type {
  Assignment,
  DateStr,
  Gap,
  GapCandidate,
  ScheduleInput,
  ScheduleResult,
  Staff,
  StaffSummary,
  TimeRange,
  Warning,
} from './types.js';

/**
 * 1日の考え方:
 * - 営業時間中は常に1名いる状態を作る（必要人数1名）。
 * - 店主が店にいる日は休憩を回せるので、1人で通し（最長 maxShiftMinutes）でもよい。
 * - 店主がいない日は1人 soloMaxMinutes まで。超える分は引き継ぎ（例: 11–17 + 17–19）。
 * - 誰も入れない時間帯は「穴」として、店主が入る / 休みにする をオーナーに提案する。
 *
 * 割り当ての優先度（コストが小さいほど良い）:
 *   引き継ぎ回数が少ない > メインを長く > 優先順位 > その週の勤務時間が少ない人
 */
const COST = {
  segment: 100,
  /** サブを1時間入れるごとのコスト（メインの空きをサブで埋める＝メインの時間を長く） */
  subRolePerHour: 40,
  /** 優先順位1つにつき、1時間あたりのコスト */
  perPriorityPerHour: 3,
  /** その週すでに働いた1時間ごとのコスト（偏りを抑える） */
  perWeeklyHour: 3,
  underWeeklyMin: -150,
  nonStandardHandover: 50,
  gapBase: 10_000,
  gapPerMinute: 100,
} as const;

interface Tracker {
  /** staffId → 週開始日 → 分 */
  weekMinutes: Map<string, Map<DateStr, number>>;
  /** staffId → 週開始日 → 出勤日数 */
  weekDays: Map<string, Map<DateStr, number>>;
  /** staffId → 出勤した日付 */
  workedDates: Map<string, Set<DateStr>>;
}

function newTracker(): Tracker {
  return { weekMinutes: new Map(), weekDays: new Map(), workedDates: new Map() };
}

function bump(map: Map<string, Map<DateStr, number>>, staffId: string, key: DateStr, by: number) {
  let inner = map.get(staffId);
  if (!inner) map.set(staffId, (inner = new Map()));
  inner.set(key, (inner.get(key) ?? 0) + by);
}

function record(t: Tracker, a: Assignment, weekStart: DateStr) {
  bump(t.weekMinutes, a.staffId, weekStart, a.end - a.start);
  let dates = t.workedDates.get(a.staffId);
  if (!dates) t.workedDates.set(a.staffId, (dates = new Set()));
  if (!dates.has(a.date)) {
    dates.add(a.date);
    bump(t.weekDays, a.staffId, weekStart, 1);
  }
}

/** その日に出勤すると何連勤目になるか */
function consecutiveIfWorking(t: Tracker, staffId: string, date: DateStr): number {
  const dates = t.workedDates.get(staffId);
  let n = 1;
  let d = addDays(date, -1);
  while (dates?.has(d)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

type Segment = { staffId: string | null; start: number; end: number };

interface DayContext {
  date: DateStr;
  hours: TimeRange;
  cap: number;
  standardPoints: Set<number>;
  /** その日に出勤可能（日単位のルールを満たす）スタッフ */
  eligible: { staff: Staff; avail: TimeRange; weekMinutes: number }[];
}

/** 区間 [a, b] をスタッフ e に割り当てたときのコスト。割り当て不可なら null */
function segmentCost(ctx: DayContext, idx: number, a: number, b: number, minShift: number): number | null {
  const e = ctx.eligible[idx]!;
  const len = b - a;
  if (a < e.avail.start || b > e.avail.end) return null;
  if (len < minShift || len > ctx.cap) return null;
  if (e.staff.weeklyMaxHours !== undefined && e.weekMinutes + len > e.staff.weeklyMaxHours * 60) return null;

  const hours = len / 60;
  let cost =
    COST.segment + e.staff.priority * COST.perPriorityPerHour * hours + (e.weekMinutes / 60) * COST.perWeeklyHour;
  if (e.staff.role === 'sub') cost += COST.subRolePerHour * hours;
  if (e.staff.weeklyMinHours !== undefined && e.weekMinutes < e.staff.weeklyMinHours * 60) {
    cost += COST.underWeeklyMin;
  }
  return cost;
}

/**
 * 営業時間を区間に分けて、コスト最小の割り当てを動的計画法で求める。
 * 状態 = (今の時刻の位置, 直前の担当者, その日すでに入った人の集合)
 */
function planDay(ctx: DayContext, minShift: number): Segment[] {
  const { hours, eligible } = ctx;
  const pointSet = new Set<number>([hours.start, hours.end]);
  for (const p of ctx.standardPoints) if (p > hours.start && p < hours.end) pointSet.add(p);
  for (const e of eligible) {
    for (const p of [e.avail.start, e.avail.end]) if (p > hours.start && p < hours.end) pointSet.add(p);
  }
  const points = [...pointSet].sort((x, y) => x - y);
  const n = points.length;
  const memo = new Map<string, { cost: number; plan: Segment[] }>();

  const boundaryCost = (p: number) =>
    p === hours.start || p === hours.end || ctx.standardPoints.has(p) ? 0 : COST.nonStandardHandover;

  // last: -1 = 開始直後, -2 = 直前が穴, それ以外 = eligible の添字
  const solve = (i: number, last: number, mask: number): { cost: number; plan: Segment[] } => {
    if (i === n - 1) return { cost: 0, plan: [] };
    const key = `${i}|${last}|${mask}`;
    const cached = memo.get(key);
    if (cached) return cached;

    let best: { cost: number; plan: Segment[] } = { cost: Infinity, plan: [] };
    const a = points[i]!;
    for (let j = i + 1; j < n; j++) {
      const b = points[j]!;
      const rest = (nextLast: number, nextMask: number) => solve(j, nextLast, nextMask);
      const edge = j === n - 1 ? 0 : boundaryCost(b);

      // 穴（連続する穴は1つにまとめるため、直前が穴なら穴は置かない）
      if (last !== -2) {
        const r = rest(-2, mask);
        const c = COST.gapBase + (b - a) * COST.gapPerMinute + r.cost;
        if (c < best.cost) best = { cost: c, plan: [{ staffId: null, start: a, end: b }, ...r.plan] };
      }
      // スタッフ（1日1回まで）
      for (let k = 0; k < eligible.length; k++) {
        if (mask & (1 << k)) continue;
        const sc = segmentCost(ctx, k, a, b, minShift);
        if (sc === null) continue;
        const r = rest(k, mask | (1 << k));
        const c = sc + edge + r.cost;
        if (c < best.cost) {
          best = { cost: c, plan: [{ staffId: eligible[k]!.staff.id, start: a, end: b }, ...r.plan] };
        }
      }
    }
    memo.set(key, best);
    return best;
  };

  return solve(0, -1, 0).plan;
}

function gapCandidates(
  input: ScheduleInput,
  date: DateStr,
  gap: TimeRange,
  dayAssigned: Set<string>,
  blocked: Map<string, string>,
): GapCandidate[] {
  const out: GapCandidate[] = [];
  for (const s of input.staff) {
    if (!s.active) continue;
    const av = input.availability[s.id]?.[date];
    if (!av || av.end <= gap.start || av.start >= gap.end) continue;
    const parts = [`${formatMinutes(av.start)}–${formatMinutes(av.end)} なら入れる`];
    if (dayAssigned.has(s.id)) parts.push('この日は別の時間帯に配置済み');
    const reason = blocked.get(s.id);
    if (reason) parts.push(reason);
    out.push({ staffId: s.id, note: parts.join(' / ') });
  }
  return out;
}

export function buildSchedule(input: ScheduleInput): ScheduleResult {
  const { settings } = input;
  const staffById = new Map(input.staff.map((s) => [s.id, s]));
  const ownerAway = new Set(input.ownerAwayDates);
  const closed = new Set(settings.closedDates);
  const standardPoints = new Set(settings.handoverPoints);
  const tracker = newTracker();
  for (const a of input.priorAssignments ?? []) record(tracker, a, weekStartOf(a.date, settings.weekStartsOn));

  const assignments: Assignment[] = [];
  const gaps: Gap[] = [];

  for (const date of datesInMonth(input.month)) {
    const hours = settings.businessHours[weekdayOf(date)];
    if (!hours || closed.has(date)) continue;
    const weekStart = weekStartOf(date, settings.weekStartsOn);
    const isOwnerAway = ownerAway.has(date);
    const cap = isOwnerAway ? settings.soloMaxMinutes : settings.maxShiftMinutes;

    const eligible: DayContext['eligible'] = [];
    const blocked = new Map<string, string>();
    for (const s of input.staff) {
      if (!s.active) continue;
      const avail = input.availability[s.id]?.[date];
      if (!avail) continue;
      const days = tracker.weekDays.get(s.id)?.get(weekStart) ?? 0;
      if (s.maxDaysPerWeek !== undefined && days >= s.maxDaysPerWeek) {
        blocked.set(s.id, `週の出勤日数が上限（${s.maxDaysPerWeek}日）`);
        continue;
      }
      if (s.maxConsecutiveDays !== undefined && consecutiveIfWorking(tracker, s.id, date) > s.maxConsecutiveDays) {
        blocked.set(s.id, `連勤の上限（${s.maxConsecutiveDays}日）`);
        continue;
      }
      const weekMinutes = tracker.weekMinutes.get(s.id)?.get(weekStart) ?? 0;
      if (s.weeklyMaxHours !== undefined && weekMinutes + settings.minShiftMinutes > s.weeklyMaxHours * 60) {
        blocked.set(s.id, `週の上限時間（${s.weeklyMaxHours}時間）`);
        continue;
      }
      eligible.push({ staff: s, avail, weekMinutes });
    }

    const plan = planDay(
      { date, hours, cap, standardPoints, eligible },
      settings.minShiftMinutes,
    );

    const dayAssigned = new Set<string>();
    for (const seg of plan) {
      if (seg.staffId === null) continue;
      const a: Assignment = { date, staffId: seg.staffId, start: seg.start, end: seg.end };
      assignments.push(a);
      record(tracker, a, weekStart);
      dayAssigned.add(seg.staffId);
    }
    for (const seg of plan) {
      if (seg.staffId !== null) continue;
      gaps.push({
        date,
        start: seg.start,
        end: seg.end,
        options: isOwnerAway ? ['close'] : ['owner', 'close'],
        candidates: gapCandidates(input, date, seg, dayAssigned, blocked),
      });
    }
  }

  return {
    assignments,
    gaps,
    summaries: summarize(input, assignments),
    warnings: weeklyMinWarnings(input, assignments, staffById),
  };
}

function summarize(input: ScheduleInput, assignments: Assignment[]): StaffSummary[] {
  return input.staff
    .filter((s) => s.active)
    .map((s) => {
      const mine = assignments.filter((a) => a.staffId === s.id);
      const weeklyMinutes: Record<DateStr, number> = {};
      for (const a of mine) {
        const w = weekStartOf(a.date, input.settings.weekStartsOn);
        weeklyMinutes[w] = (weeklyMinutes[w] ?? 0) + (a.end - a.start);
      }
      const totalMinutes = mine.reduce((sum, a) => sum + (a.end - a.start), 0);
      return {
        staffId: s.id,
        totalMinutes,
        days: new Set(mine.map((a) => a.date)).size,
        weeklyMinutes,
        estimatedWage: s.hourlyWage === undefined ? null : Math.round((totalMinutes / 60) * s.hourlyWage),
      };
    });
}

/** 週の目標下限に届かない週を警告（月をまたぐ最初・最後の週は対象外） */
function weeklyMinWarnings(
  input: ScheduleInput,
  assignments: Assignment[],
  staffById: Map<string, Staff>,
): Warning[] {
  const { weekStartsOn } = input.settings;
  const dates = datesInMonth(input.month);
  const fullWeeks = [...new Set(dates.map((d) => weekStartOf(d, weekStartsOn)))].filter(
    (w) => w >= dates[0]! && addDays(w, 6) <= dates[dates.length - 1]!,
  );
  const warnings: Warning[] = [];
  for (const s of staffById.values()) {
    if (!s.active || s.weeklyMinHours === undefined) continue;
    for (const w of fullWeeks) {
      const minutes = assignments
        .filter((a) => a.staffId === s.id && weekStartOf(a.date, weekStartsOn) === w)
        .reduce((sum, a) => sum + (a.end - a.start), 0);
      if (minutes < s.weeklyMinHours * 60) {
        warnings.push({
          staffId: s.id,
          weekStart: w,
          message: `${w} の週は ${minutes / 60} 時間（目標 ${s.weeklyMinHours} 時間に届いていません）`,
        });
      }
    }
  }
  return warnings;
}
