import { describe, expect, it } from 'vitest';
import { signLink, verifyLink } from '../src/auth.js';
import { dailyActions, nextMonth, nextNineJst, todayJst } from '../src/flow/dates.js';
import { findOpenGaps } from '../src/flow/gaps.js';
import { splitMessage } from '../src/discord/api.js';
import { DEFAULT_SETTINGS, toStoreSettings, validateSettings } from '../src/settings.js';

describe('日付', () => {
  it('日本時間で日付を判定する（UTC 15時 = 翌日0時）', () => {
    expect(todayJst(Date.UTC(2026, 11, 31, 15, 0))).toBe('2027-01-01');
    expect(nextMonth('2026-12-16')).toBe('2027-01');
  });
  it('設定した日付で処理を決める', () => {
    const s = { collectOpenDay: 15, reminderDays: [20, 23], deadlineDay: 25 };
    expect(dailyActions(15, s)).toEqual(['open']);
    expect(dailyActions(23, s)).toEqual(['remind']);
    expect(dailyActions(25, s)).toEqual(['deadline']);
    expect(dailyActions(1, s)).toEqual([]);
  });
});

describe('リンクの署名', () => {
  it('正しいトークンだけ通す', async () => {
    const t = await signLink('s', { scope: 'submit', sub: 'a', exp: 2_000_000_000 });
    expect((await verifyLink('s', t))?.sub).toBe('a');
    expect(await verifyLink('other', t)).toBeNull();
    expect(await verifyLink('s', t.replace(/^./, 'x'))).toBeNull();
  });
  it('期限切れは通さない', async () => {
    const t = await signLink('s', { scope: 'owner', sub: 'owner', exp: 100 });
    expect(await verifyLink('s', t)).toBeNull();
  });
});

describe('未決定の穴', () => {
  const store = toStoreSettings(DEFAULT_SETTINGS, []);
  it('シフトと「休みにする」で埋まっていない時間だけ残る', () => {
    const gaps = findOpenGaps(
      '2027-01',
      { ...store, closedDates: [] },
      [{ date: '2027-01-01', start: 660, end: 1020 }],
      [{ date: '2027-01-01', start: 1020, end: 1080 }],
    );
    expect(gaps.filter((g) => g.date === '2027-01-01')).toEqual([{ date: '2027-01-01', start: 1080, end: 1140 }]);
    expect(gaps).toHaveLength(31);
  });
});

describe('設定のチェック', () => {
  it('締切が開始日より前ならエラー', () => {
    expect(() => validateSettings({ ...DEFAULT_SETTINGS, deadlineDay: 10 })).toThrow();
    expect(() => validateSettings(DEFAULT_SETTINGS)).not.toThrow();
  });
});

it('長いメッセージは2000文字以内に分ける', () => {
  const parts = splitMessage(Array(200).fill('1/1(金) Aさん 11:00–19:00').join('\n'));
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.every((p) => p.length <= 1900)).toBe(true);
});

describe('nextNineJst', () => {
  it('次の 9:00 JST を返す', () => {
    // 2026-12-16 18:00 JST = 09:00 UTC → 翌 12-17 9:00 JST
    expect(new Date(nextNineJst(Date.UTC(2026, 11, 16, 9))).toISOString()).toBe('2026-12-17T00:00:00.000Z');
    // 2026-12-31 08:59 JST → 当日 9:00 JST
    expect(new Date(nextNineJst(Date.UTC(2026, 11, 30, 23, 59))).toISOString()).toBe('2026-12-31T00:00:00.000Z');
    // ちょうど 9:00 JST → 翌日
    expect(new Date(nextNineJst(Date.UTC(2026, 11, 31, 0))).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});
