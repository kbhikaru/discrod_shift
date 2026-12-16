import * as db from '../db.js';
import type { Env } from '../env.js';
import { monthLabel } from '../flow/dates.js';
import { ownerLink, submitLink } from '../flow/links.js';
import { SUBMIT_BUTTON_ID } from '../flow/period.js';
import { checkChannelAccess, checkDiscordConfig, ephemeral, registerCommands } from './api.js';
import { COMMANDS } from './commands.js';

interface Interaction {
  type: number;
  data?: { name?: string; custom_id?: string };
  member?: { user: DiscordUser; nick?: string | null };
  user?: DiscordUser;
}

interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
}

export async function handleInteraction(env: Env, i: Interaction, ctx?: ExecutionContext): Promise<Response> {
  if (i.type === 1) {
    // PING: Developer Portal で接続先 URL を保存したときに届く。ついでにコマンドを登録する
    ctx?.waitUntil(registerCommands(env, Object.values(COMMANDS)));
    ctx?.waitUntil(checkDiscordConfig(env).catch((e) => console.error('config check', e)));
    return Response.json({ type: 1 });
  }

  const user = i.member?.user ?? i.user;
  if (!user) return ephemeral({ content: 'ユーザーを確認できませんでした。' });
  const displayName = i.member?.nick ?? user.global_name ?? user.username;
  const isOwner = user.id === env.OWNER_DISCORD_USER_ID;

  const name = i.type === 2 ? i.data?.name : i.type === 3 && i.data?.custom_id === SUBMIT_BUTTON_ID ? COMMANDS.submit.name : null;

  switch (name) {
    case COMMANDS.submit.name:
      return isOwner ? ownerSubmit(env) : staffSubmit(env, user.id, displayName);
    case COMMANDS.admin.name:
      if (!isOwner) return ephemeral({ content: 'このコマンドは店主だけが使えます。' });
      ctx?.waitUntil(checkChannelAccess(env).catch((e) => console.error('access check', e)));
      return ephemeral({ content: '管理画面のリンクです（7日間有効）。', buttons: [{ label: '管理画面を開く', url: await ownerLink(env) }] });
    case COMMANDS.status.name:
      if (!isOwner) return ephemeral({ content: 'このコマンドは店主だけが使えます。' });
      return status(env);
    default:
      return ephemeral({ content: '不明な操作です。' });
  }
}

async function staffSubmit(env: Env, discordUserId: string, displayName: string): Promise<Response> {
  const staff = await db.findStaffByDiscord(env.DB, discordUserId);
  if (!staff || !staff.active) {
    await db.addPendingMember(env.DB, { discordUserId, displayName });
    return ephemeral({ content: 'まだスタッフとして登録されていません。店主に登録をお願いしました。登録後にもう一度お試しください。' });
  }
  const open = await db.latestOpenPeriod(env.DB);
  if (!open || open.status !== 'collecting') {
    return ephemeral({ content: '今は受付中のシフト募集がありません。' });
  }
  return ephemeral({
    content: `${monthLabel(open.month)}の希望入力ページです（あなた専用のリンクなので、他の人に共有しないでください）。`,
    buttons: [{ label: '希望を入力する', url: await submitLink(env, staff.id, open.month) }],
  });
}

async function ownerSubmit(env: Env): Promise<Response> {
  const open = await db.latestOpenPeriod(env.DB);
  if (!open) return ephemeral({ content: '受付中の募集はありません。管理画面から募集を始められます。', buttons: [{ label: '管理画面', url: await ownerLink(env) }] });
  return ephemeral({
    content: `${monthLabel(open.month)}の店主の不在日（休憩を回せない日）を入力してください。`,
    buttons: [{ label: '不在日を入力', url: await ownerLink(env, '/owner/away', { month: open.month }) }],
  });
}

async function status(env: Env): Promise<Response> {
  const open = await db.latestOpenPeriod(env.DB);
  if (!open) return ephemeral({ content: '受付中の募集はありません。' });
  const staff = await db.listStaff(env.DB, true);
  const done = await db.submittedStaffIds(env.DB, open.month);
  const ok = staff.filter((s) => done.has(s.id)).map((s) => s.name);
  const ng = staff.filter((s) => !done.has(s.id)).map((s) => s.name);
  return ephemeral({
    content: [
      `**${monthLabel(open.month)}** の提出状況（${ok.length}/${staff.length}人）`,
      `✅ 提出済み: ${ok.join('、') || 'なし'}`,
      `⏳ 未提出: ${ng.join('、') || 'なし'}`,
    ].join('\n'),
  });
}
