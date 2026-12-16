// Discord にスラッシュコマンドを登録する。
// 使い方: DISCORD_APP_ID=... DISCORD_BOT_TOKEN=... npm run register-commands
import { readFileSync } from 'node:fs';

const { DISCORD_APP_ID, DISCORD_BOT_TOKEN } = process.env;
if (!DISCORD_APP_ID || !DISCORD_BOT_TOKEN) {
  console.error('DISCORD_APP_ID と DISCORD_BOT_TOKEN を環境変数で指定してください');
  process.exit(1);
}
const commands = Object.values(JSON.parse(readFileSync(new URL('../src/discord/commands.json', import.meta.url), 'utf8')));
const res = await fetch(`https://discord.com/api/v10/applications/${DISCORD_APP_ID}/commands`, {
  method: 'PUT',
  headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(commands),
});
console.log(res.status, await res.text());
