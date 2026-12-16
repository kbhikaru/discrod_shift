import type { Env } from '../env.js';

const API = 'https://discord.com/api/v10';

export interface Button {
  label: string;
  customId?: string;
  url?: string;
}

export interface MessagePayload {
  content: string;
  buttons?: Button[];
}

function toBody(p: MessagePayload) {
  return {
    content: p.content,
    allowed_mentions: { parse: [] as string[] },
    components: p.buttons?.length
      ? [
          {
            type: 1,
            components: p.buttons.map((b) =>
              b.url
                ? { type: 2, style: 5, label: b.label, url: b.url }
                : { type: 2, style: 1, label: b.label, custom_id: b.customId },
            ),
          },
        ]
      : [],
  };
}

async function call(env: Env, path: string, body: unknown): Promise<unknown> {
  if (!env.DISCORD_BOT_TOKEN) {
    console.log(`[discord:skip] ${path} ${JSON.stringify(body)}`);
    return null;
  }
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Discord API ${path} failed: ${res.status} ${await res.text()}`);
  return res.json();
}

/** Discord の1メッセージは2000文字まで。行単位で分割して送る */
export function splitMessage(text: string, limit = 1900): string[] {
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    if (cur && cur.length + line.length + 1 > limit) {
      out.push(cur);
      cur = '';
    }
    cur = cur ? `${cur}\n${line}` : line;
  }
  if (cur) out.push(cur);
  return out;
}

export async function postToChannel(env: Env, channelId: string, p: MessagePayload): Promise<void> {
  const parts = splitMessage(p.content);
  for (const [i, content] of parts.entries()) {
    await call(env, `/channels/${channelId}/messages`, toBody({ content, buttons: i === parts.length - 1 ? p.buttons : [] }));
  }
}

export async function sendDm(env: Env, userId: string, p: MessagePayload): Promise<void> {
  const ch = (await call(env, '/users/@me/channels', { recipient_id: userId })) as { id: string } | null;
  if (!ch) {
    console.log(`[discord:skip] DM to ${userId}: ${p.content}`);
    return;
  }
  await postToChannel(env, ch.id, p);
}

/** スラッシュコマンド・ボタンへの返信（本人にだけ見える） */
export function ephemeral(p: MessagePayload): Response {
  return Response.json({ type: 4, data: { ...toBody(p), flags: 64 } });
}

/**
 * スラッシュコマンドを Discord に登録する（何度呼んでも同じ結果になる）。
 * Developer Portal で Interactions Endpoint URL を保存したとき（PING）と、毎日の定期実行で呼ぶ。
 */
export async function registerCommands(env: Env, commands: unknown[]): Promise<void> {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_APP_ID) return;
  const res = await fetch(`${API}/applications/${env.DISCORD_APP_ID}/commands`, {
    method: 'PUT',
    headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!res.ok) console.error('register commands failed', res.status, await res.text());
}
