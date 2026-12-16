import * as db from '../db.js';
import { postToChannel, sendDm } from '../discord/api.js';
import type { Env } from '../env.js';
import { buildSchedule } from '../scheduler/scheduler.js';
import { formatMinutes } from '../scheduler/time.js';
import { loadSettings, toStoreSettings } from '../settings.js';
import { syncMonthToSquare } from '../square/index.js';
import { dailyActions, dateLabel, monthLabel, nextMonth, prevMonth, todayJst } from './dates.js';
import { findOpenGaps } from './gaps.js';
import { ownerLink, submitLink } from './links.js';

export const SUBMIT_BUTTON_ID = 'submit';

/** 募集を始めて、チャンネルに案内を投稿する */
export async function openCollection(env: Env, month: string, deadlineDay: number): Promise<boolean> {
  if (await db.getPeriod(env.DB, month)) return false;
  await db.setPeriod(env.DB, month, 'collecting');
  await postToChannel(env, env.SHIFT_CHANNEL_ID, {
    content: [
      `📅 **${monthLabel(month)}のシフト希望の受付を始めました**`,
      `下のボタンから、入れる日と時間帯を入力してください（締切: 毎月${deadlineDay}日）。`,
      'ボタンを押すと、あなた専用の入力ページのリンクが届きます。',
    ].join('\n'),
    buttons: [{ label: '希望を入力する', customId: SUBMIT_BUTTON_ID }],
  });
  return true;
}

/** 未提出のスタッフに DM、店主には不在日の入力をお願いする */
export async function remindUnsubmitted(env: Env, month: string): Promise<string[]> {
  const staff = await db.listStaff(env.DB, true);
  const done = await db.submittedStaffIds(env.DB, month);
  const reminded: string[] = [];
  for (const s of staff) {
    if (done.has(s.id) || !s.discordUserId) continue;
    await sendDm(env, s.discordUserId, {
      content: `⏰ ${monthLabel(month)}のシフト希望がまだ届いていません。こちらから入力をお願いします。`,
      buttons: [{ label: '希望を入力する', url: await submitLink(env, s.id, month) }],
    });
    reminded.push(s.name);
  }
  await sendDm(env, env.OWNER_DISCORD_USER_ID, {
    content: [
      `⏰ ${monthLabel(month)}の提出状況: ${done.size}/${staff.length}人`,
      reminded.length ? `未提出（DM しました）: ${reminded.join('、')}` : '全員提出済みです。',
      '店主の不在日（休憩を回せない日）の入力もお忘れなく。',
    ].join('\n'),
    buttons: [{ label: '不在日を入力', url: await ownerLink(env, '/owner/away', { month }) }],
  });
  return reminded;
}

/** 希望からシフト案を作り直し、店主に DM する */
export async function generateDraft(env: Env, month: string, notify = true): Promise<{ gaps: number }> {
  const [staff, availability, ownerAwayDates, settings, closed, prior] = await Promise.all([
    db.listStaff(env.DB, true),
    db.getAvailability(env.DB, month),
    db.getOwnerAwayDates(env.DB, month),
    loadSettings(env.DB),
    db.listClosedDates(env.DB),
    db.listShifts(env.DB, prevMonth(month)),
  ]);
  const store = toStoreSettings(settings, closed.map((c) => c.date));
  const result = buildSchedule({
    month,
    staff,
    availability,
    ownerAwayDates,
    settings: store,
    priorAssignments: prior.flatMap((p) => (p.staffId ? [{ ...p, staffId: p.staffId }] : [])),
  });
  await db.replaceShifts(env.DB, month, result.assignments);
  await db.setPeriod(env.DB, month, 'drafted');

  if (notify) {
    const gaps = result.gaps.map(
      (g) => `・${dateLabel(g.date)} ${formatMinutes(g.start)}–${formatMinutes(g.end)}${g.options.includes('owner') ? '' : '（店主不在日）'}`,
    );
    await sendDm(env, env.OWNER_DISCORD_USER_ID, {
      content: [
        `📝 **${monthLabel(month)}のシフト案ができました**`,
        gaps.length ? `誰も入れない時間帯が ${gaps.length} 件あります（店主が入る / 休みにする を選んでください）:` : '穴はありません 🎉',
        ...gaps,
        ...result.warnings.map((w) => `⚠️ ${staff.find((s) => s.id === w.staffId)?.name ?? ''}: ${w.message}`),
      ].join('\n'),
      buttons: [{ label: 'シフト案を確認する', url: await ownerLink(env, '/owner/review', { month }) }],
    });
  }
  return { gaps: result.gaps.length };
}

/** 全員の提出がそろったら、締切を待たずに案を作る */
export async function maybeAutoGenerate(env: Env, month: string): Promise<boolean> {
  if ((await db.getPeriod(env.DB, month)) !== 'collecting') return false;
  const staff = await db.listStaff(env.DB, true);
  const done = await db.submittedStaffIds(env.DB, month);
  if (staff.length === 0 || !staff.every((s) => done.has(s.id))) return false;
  await generateDraft(env, month);
  return true;
}

export class PublishError extends Error {}

export interface PublishReport {
  /** 画面に出すメッセージ */
  message: string;
  warnings: string[];
}

/**
 * シフトを確定する: Square に登録・公開 → チャンネルに投稿。
 * 確定後に手直しした場合も、もう一度呼ぶと差分だけ Square に反映して再投稿する。
 */
export async function publish(env: Env, month: string): Promise<PublishReport> {
  const [shifts, closures, staff, settings, closed, before] = await Promise.all([
    db.listShifts(env.DB, month),
    db.listClosures(env.DB, month),
    db.listStaff(env.DB),
    loadSettings(env.DB),
    db.listClosedDates(env.DB),
    db.getPeriod(env.DB, month),
  ]);
  const gaps = findOpenGaps(month, toStoreSettings(settings, closed.map((c) => c.date)), shifts, closures);
  if (gaps.length) {
    throw new PublishError(`まだ決まっていない時間帯が ${gaps.length} 件あります（店主が入る / 休みにする を選んでください）`);
  }

  const sq = await syncMonthToSquare(env, month);
  let squareLine: string;
  let warnings: string[] = [];
  if ('skipped' in sq) {
    squareLine = 'Square は未設定のため登録していません';
  } else {
    warnings = sq.warnings;
    if (sq.error) {
      throw new PublishError(
        `Square への反映が途中で止まりました: ${sq.error}\n（登録済みの分は保存されています。もう一度押すと続きから反映します）`,
      );
    }
    squareLine = `Square: 新規 ${sq.created}件 / 更新 ${sq.updated}件 / 削除 ${sq.deleted}件 / 公開 ${sq.published}件`;
  }
  await db.setPeriod(env.DB, month, 'published');

  const name = (id: string | null) => (id ? staff.find((s) => s.id === id)?.name ?? '?' : '店主');
  const byDate = new Map<string, string[]>();
  for (const s of shifts) {
    const list = byDate.get(s.date) ?? [];
    list.push(`${name(s.staffId)} ${formatMinutes(s.start)}–${formatMinutes(s.end)}`);
    byDate.set(s.date, list);
  }
  for (const c of closures) {
    const list = byDate.get(c.date) ?? [];
    list.push(`休み ${formatMinutes(c.start)}–${formatMinutes(c.end)}`);
    byDate.set(c.date, list);
  }
  const lines = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, l]) => `${dateLabel(d)} ${l.join(' / ')}`);
  const title = before === 'published' ? `🔄 **${monthLabel(month)}のシフトが更新されました**` : `✅ **${monthLabel(month)}のシフトが確定しました**`;
  await postToChannel(env, env.SHIFT_CHANNEL_ID, { content: [title, '```', ...lines, '```'].join('\n') });
  if (warnings.length) {
    await sendDm(env, env.OWNER_DISCORD_USER_ID, {
      content: [`⚠️ ${monthLabel(month)}のシフトを Square に反映するときの注意:`, ...warnings.map((w) => `・${w}`)].join('\n'),
    });
  }
  return { message: `確定してチャンネルに投稿しました。${squareLine}`, warnings };
}

/** 毎日の定期実行 */
export async function runDaily(env: Env, now = Date.now()): Promise<string[]> {
  const today = todayJst(now);
  const day = Number(today.slice(8, 10));
  const month = nextMonth(today);
  const settings = await loadSettings(env.DB);
  const log: string[] = [];
  for (const action of dailyActions(day, settings)) {
    if (action === 'open') {
      if (await openCollection(env, month, settings.deadlineDay)) log.push(`open ${month}`);
    } else if (action === 'remind') {
      if ((await db.getPeriod(env.DB, month)) === 'collecting') {
        log.push(`remind ${month}: ${(await remindUnsubmitted(env, month)).join(',')}`);
      }
    } else if (action === 'deadline') {
      if ((await db.getPeriod(env.DB, month)) === 'collecting') {
        await generateDraft(env, month);
        log.push(`draft ${month}`);
      }
    }
  }
  return log;
}
