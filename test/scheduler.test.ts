import { describe, expect, it } from 'vitest';
import { buildSchedule } from '../src/scheduler/scheduler.js';
import { datesInMonth, toMinutes } from '../src/scheduler/time.js';
import type { Assignment, ScheduleInput, Staff, StoreSettings, TimeRange } from '../src/scheduler/types.js';

const H = (s: string, e: string): TimeRange => ({ start: toMinutes(s), end: toMinutes(e) });
const ALL_DAY = H('11:00', '19:00');

const settings: StoreSettings = {
  businessHours: { 0: ALL_DAY, 1: ALL_DAY, 2: ALL_DAY, 3: ALL_DAY, 4: ALL_DAY, 5: ALL_DAY, 6: ALL_DAY },
  closedDates: [],
  handoverPoints: [toMinutes('13:00'), toMinutes('17:00')],
  soloMaxMinutes: 6 * 60,
  maxShiftMinutes: 8 * 60,
  minShiftMinutes: 2 * 60,
  weekStartsOn: 1,
};

const staff = (id: string, role: Staff['role'], priority: number, extra: Partial<Staff> = {}): Staff => ({
  id,
  name: id,
  role,
  priority,
  active: true,
  ...extra,
});

/** 2027年1月で、指定日だけ入力したケースを作る */
function input(partial: Partial<ScheduleInput>): ScheduleInput {
  return {
    month: '2027-01',
    staff: [],
    availability: {},
    ownerAwayDates: [],
    settings: { ...settings, closedDates: datesInMonth('2027-01').filter((d) => d !== '2027-01-13') },
    ...partial,
  };
}

const minutes = (a: Assignment) => a.end - a.start;

describe('buildSchedule（1日分）', () => {
  it('店主が店にいる日は、メイン1人で通し（11–19）', () => {
    const r = buildSchedule(
      input({ staff: [staff('main1', 'main', 1)], availability: { main1: { '2027-01-13': ALL_DAY } } }),
    );
    expect(r.assignments).toEqual([{ date: '2027-01-13', staffId: 'main1', ...ALL_DAY }]);
    expect(r.gaps).toEqual([]);
  });

  it('店主がいない日は6時間までで引き継ぐ（メインが6時間、残りをサブ）', () => {
    const r = buildSchedule(
      input({
        staff: [staff('main1', 'main', 1), staff('sub1', 'sub', 1)],
        availability: { main1: { '2027-01-13': ALL_DAY }, sub1: { '2027-01-13': ALL_DAY } },
        ownerAwayDates: ['2027-01-13'],
      }),
    );
    expect(r.gaps).toEqual([]);
    expect(r.assignments).toHaveLength(2);
    expect(minutes(r.assignments.find((a) => a.staffId === 'main1')!)).toBe(360);
    expect(minutes(r.assignments.find((a) => a.staffId === 'sub1')!)).toBe(120);
  });

  it('メインがいればサブより優先する', () => {
    const r = buildSchedule(
      input({
        staff: [staff('sub1', 'sub', 1), staff('main1', 'main', 2)],
        availability: { main1: { '2027-01-13': ALL_DAY }, sub1: { '2027-01-13': ALL_DAY } },
      }),
    );
    expect(r.assignments.map((a) => a.staffId)).toEqual(['main1']);
  });

  it('同じ役割なら優先順位が上の人', () => {
    const r = buildSchedule(
      input({
        staff: [staff('mainB', 'main', 2), staff('mainA', 'main', 1)],
        availability: { mainA: { '2027-01-13': ALL_DAY }, mainB: { '2027-01-13': ALL_DAY } },
      }),
    );
    expect(r.assignments.map((a) => a.staffId)).toEqual(['mainA']);
  });

  it('部分的にしか入れない人は、その時間帯で使い、残りは穴として提案', () => {
    const r = buildSchedule(
      input({ staff: [staff('sub1', 'sub', 1)], availability: { sub1: { '2027-01-13': H('11:00', '15:00') } } }),
    );
    expect(r.assignments).toEqual([{ date: '2027-01-13', staffId: 'sub1', ...H('11:00', '15:00') }]);
    expect(r.gaps).toEqual([
      { date: '2027-01-13', ...H('15:00', '19:00'), options: ['owner', 'close'], candidates: [] },
    ]);
  });

  it('店主がいない日の穴は「休みにする」だけを提案し、入れそうな人を添える', () => {
    const r = buildSchedule(
      input({
        staff: [staff('main1', 'main', 1)],
        availability: { main1: { '2027-01-13': ALL_DAY } },
        ownerAwayDates: ['2027-01-13'],
      }),
    );
    expect(r.assignments).toHaveLength(1);
    expect(minutes(r.assignments[0]!)).toBe(360);
    expect(r.gaps).toHaveLength(1);
    expect(r.gaps[0]!.end - r.gaps[0]!.start).toBe(120);
    expect(r.gaps[0]!.options).toEqual(['close']);
    expect(r.gaps[0]!.candidates[0]!.staffId).toBe('main1');
  });

  it('誰も入れない日は終日が穴', () => {
    const r = buildSchedule(input({ staff: [staff('main1', 'main', 1)] }));
    expect(r.assignments).toEqual([]);
    expect(r.gaps).toEqual([
      { date: '2027-01-13', ...ALL_DAY, options: ['owner', 'close'], candidates: [] },
    ]);
  });
});

describe('buildSchedule（1か月分）', () => {
  const month = '2027-01';
  const everyDay = Object.fromEntries(datesInMonth(month).map((d) => [d, ALL_DAY]));
  const base = (s: Staff[], extra: Partial<ScheduleInput> = {}): ScheduleInput => ({
    month,
    staff: s,
    availability: Object.fromEntries(s.map((x) => [x.id, everyDay])),
    ownerAwayDates: [],
    settings,
    ...extra,
  });

  it('週の上限時間を超えない', () => {
    const r = buildSchedule(base([staff('main1', 'main', 1, { weeklyMaxHours: 24 }), staff('sub1', 'sub', 1)]));
    for (const minutesInWeek of Object.values(r.summaries.find((s) => s.staffId === 'main1')!.weeklyMinutes)) {
      expect(minutesInWeek).toBeLessThanOrEqual(24 * 60);
    }
    expect(r.gaps).toEqual([]);
  });

  it('連勤の上限を守る', () => {
    const r = buildSchedule(base([staff('main1', 'main', 1, { maxConsecutiveDays: 3 }), staff('sub1', 'sub', 1)]));
    const worked = new Set(r.assignments.filter((a) => a.staffId === 'main1').map((a) => a.date));
    const dates = datesInMonth(month);
    let run = 0;
    for (const d of dates) {
      run = worked.has(d) ? run + 1 : 0;
      expect(run).toBeLessThanOrEqual(3);
    }
  });

  it('メイン2人は勤務時間が偏りすぎないように回す', () => {
    const r = buildSchedule(base([staff('mainA', 'main', 1), staff('mainB', 'main', 2)]));
    const total = (id: string) => r.summaries.find((s) => s.staffId === id)!.totalMinutes;
    expect(Math.abs(total('mainA') - total('mainB'))).toBeLessThanOrEqual(8 * 60 * 6);
    expect(total('mainB')).toBeGreaterThan(0);
  });

  it('休業日は割り当てない', () => {
    const r = buildSchedule(base([staff('main1', 'main', 1)], { settings: { ...settings, closedDates: ['2027-01-01'] } }));
    expect(r.assignments.some((a) => a.date === '2027-01-01')).toBe(false);
    expect(r.gaps.some((g) => g.date === '2027-01-01')).toBe(false);
  });

  it('人件費の見込みを出す', () => {
    const r = buildSchedule(
      input({
        staff: [staff('main1', 'main', 1, { hourlyWage: 1114 })],
        availability: { main1: { '2027-01-13': ALL_DAY } },
      }),
    );
    expect(r.summaries[0]!.estimatedWage).toBe(1114 * 8);
  });
});
