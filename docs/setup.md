# 導入手順

所要時間の目安: 30分。Discord と Cloudflare の管理画面での作業があります。

## 1. Discord でボットを作る

1. https://discord.com/developers/applications →「New Application」（名前は例: シフトくん）
2. **General Information** で次の2つを控える
   - Application ID → `DISCORD_APP_ID`
   - Public Key → `DISCORD_PUBLIC_KEY`
3. **Bot** →「Reset Token」でトークンを控える → `DISCORD_BOT_TOKEN`（他人に見せない）
4. **OAuth2 → URL Generator**
   - Scopes: `bot` と `applications.commands`
   - Bot Permissions: `View Channels` / `Send Messages`
   - 出てきた URL を開いて、店の Discord サーバーに招待する
5. Discord アプリの「設定 → 詳細設定 → 開発者モード」をオンにして、次の ID をコピーする
   - 自分（店主）のアイコンを右クリック →「ユーザーIDをコピー」→ `OWNER_DISCORD_USER_ID`
   - シフト用チャンネルを右クリック →「チャンネルIDをコピー」→ `SHIFT_CHANNEL_ID`

## 2. Cloudflare に置く

```bash
npm install
npx wrangler login
npx wrangler d1 create discord-shift   # 表示された database_id を wrangler.jsonc に書く
npm run db:migrate
```

秘密情報を登録（1つずつ聞かれるので貼り付ける）:

```bash
for k in DISCORD_APP_ID DISCORD_PUBLIC_KEY DISCORD_BOT_TOKEN OWNER_DISCORD_USER_ID SHIFT_CHANNEL_ID LINK_SIGNING_SECRET; do npx wrangler secret put $k; done
```

`LINK_SIGNING_SECRET` は長いランダムな文字列にする（例: `openssl rand -hex 32` の結果）。

```bash
npm run deploy
```

表示された URL（`https://discord-shift.<アカウント>.workers.dev`）を `wrangler.jsonc` の `PUBLIC_BASE_URL` に書いて、もう一度 `npm run deploy`。

## 3. Discord とつなぐ

1. Developer Portal の **General Information → Interactions Endpoint URL** に
   `https://discord-shift.<アカウント>.workers.dev/interactions` を入れて保存（保存できれば接続 OK）
2. スラッシュコマンドを登録:

```bash
DISCORD_APP_ID=... DISCORD_BOT_TOKEN=... npm run register-commands
```

## 4. Square とつなぐ

1. https://developer.squareup.com/apps →「+」でアプリを作る（名前は例: Discord シフト）
2. 画面上部を **Production** に切り替え、**Credentials → Production Access token** を控える
   （自分の店のアカウント用のトークン。他人に見せない）
   - ボットが使う権限: シフトの読み書き（`TIMECARDS_READ` / `TIMECARDS_WRITE`）、チームメンバーの読み取り（`EMPLOYEES_READ`）
   - Production Access token はこれらの権限をすべて持つため、追加の設定は不要
3. 登録:

```bash
npx wrangler secret put SQUARE_ACCESS_TOKEN
npx wrangler secret put SQUARE_LOCATION_ID   # Square の店舗 ID（Square ダッシュボード → 店舗情報 で確認）
```

4. 管理画面の「スタッフ」で、各スタッフの「Square のチームメンバー」をプルダウンから選ぶ
5. 店主のシフトも Square に載せたい場合は「ルール設定 → Square」で店主を選ぶ（初期値は「登録しない」）

確定ボタンを押すと Square にシフトが登録・公開され、Square からスタッフに通知が届きます。
確定後に管理画面で手直しした場合は「変更を Square に反映して再投稿」で差分だけ反映されます。
Square で直接変更したシフトは上書きしません（注意として表示されます）。
休暇申請はこれまでどおり Square だけで管理します。

## 5. 使い始める

1. スタッフ全員に Discord で `/シフト提出` を1回押してもらう → 管理画面の「登録待ち」に出てくる
2. 店主が `/シフト管理` → 管理画面の「スタッフ」で、役割（メイン/サブ）・優先順位・上限時間・Square のチームメンバーを設定して登録
3. 「ルール設定」で募集開始日・締切・営業時間を確認
4. 初回はホームの「手動で募集を始める」で翌月分を開始（2回目以降は自動）

## ローカルで試す

```bash
cp .dev.vars.example .dev.vars   # 値を入れる（BOT_TOKEN が空なら Discord には送らずログに出す）
npm run db:migrate:local
npm run dev
```
