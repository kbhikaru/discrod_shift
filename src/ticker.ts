import { DurableObject } from 'cloudflare:workers';
import { registerCommands } from './discord/api.js';
import { COMMANDS } from './discord/commands.js';
import type { Env } from './env.js';
import { nextNineJst, todayJst } from './flow/dates.js';
import { runDaily } from './flow/period.js';

/**
 * 毎朝 9:00 JST に日次処理（募集開始・リマインド・締切）を動かす目覚まし。
 * Cron Trigger の代わりに Durable Object のアラームを使う
 * （無料プランの Cron 枠を他のサービスが使い切っているため）。
 */
export class DailyTicker extends DurableObject<Env> {
  /** アラームが未設定なら次の 9:00 JST にセットする（何度呼んでもよい） */
  async ensure(): Promise<number> {
    const current = await this.ctx.storage.getAlarm();
    if (current !== null) return current;
    const next = nextNineJst(Date.now());
    await this.ctx.storage.setAlarm(next);
    return next;
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    // 先に次回をセット（処理が失敗しても翌日は動く）
    await this.ctx.storage.setAlarm(nextNineJst(now));
    const today = todayJst(now);
    if ((await this.ctx.storage.get<string>('lastRun')) === today) return;
    await this.ctx.storage.put('lastRun', today);
    const log = await runDaily(this.env, now);
    console.log('daily', today, log);
    await registerCommands(this.env, Object.values(COMMANDS));
  }
}

/** 目覚ましがセットされていることを確かめる（リクエストのついでに呼ぶ） */
export async function ensureTicker(env: Env): Promise<void> {
  if (!env.TICKER) return;
  try {
    await env.TICKER.get(env.TICKER.idFromName('daily')).ensure();
  } catch (e) {
    console.error('ticker', e);
  }
}
