# 導入手順

所要時間の目安: 30分。Discord・Cloudflare・Square の管理画面での作業だけで、パソコンでのコマンド操作は不要です。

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

## 2. Cloudflare に置く（GitHub 連携）

データベース（D1 `discord-shift`）は作成・初期化済みで、ID は `wrangler.jsonc` に書いてある。

1. Cloudflare ダッシュボード → **Workers & Pages** →「作成」→ **Workers** →「Git リポジトリをインポート」
2. GitHub を連携し、リポジトリ `discrod_shift` を選ぶ
3. 設定
   - プロジェクト名（Worker 名）: `discord-shift`（`wrangler.jsonc` の name と同じにする）
   - 本番ブランチ: 開発中のブランチ（`main` にマージ後は `main`）
   - ビルドコマンド: 空欄 / デプロイコマンド: `npx wrangler deploy`（初期値のまま）
4. 「保存してデプロイ」。以後、そのブランチに push するたびに自動で反映される
5. 公開 URL: `https://discord-shift.kb-hikaru.workers.dev`

### 秘密情報・設定値

Worker の **設定 → 変数とシークレット** で「シークレット」として追加する。

| 名前 | 中身 |
|---|---|
| `DISCORD_APP_ID` | 手順1-2 |
| `DISCORD_PUBLIC_KEY` | 手順1-2 |
| `DISCORD_BOT_TOKEN` | 手順1-3 |
| `OWNER_DISCORD_USER_ID` | 手順1-5 |
| `SHIFT_CHANNEL_ID` | 手順1-5 |
| `SQUARE_ACCESS_TOKEN` | 手順4 |
| `SQUARE_LOCATION_ID` | 手順4 |
| `LINK_SIGNING_SECRET` | 長いランダムな文字列（例: パスワード生成で作った40文字以上） |

## 3. Discord とつなぐ

Developer Portal の **General Information → Interactions Endpoint URL** に
`https://discord-shift.kb-hikaru.workers.dev/interactions` を入れて保存する。
保存できれば接続 OK。このときボットがスラッシュコマンドを自動で登録する（毎朝9時にも再登録）。
コマンドが出てこないときは Discord アプリを再起動する。

## 4. Square とつなぐ

1. https://developer.squareup.com/apps →「+」でアプリを作る（名前は例: Discord シフト）
2. 画面上部を **Production** に切り替え、**Credentials → Production Access token** を控える
   （自分の店のアカウント用のトークン。他人に見せない）
   - ボットが使う権限: シフトの読み書き（`TIMECARDS_READ` / `TIMECARDS_WRITE`）、チームメンバーの読み取り（`EMPLOYEES_READ`）
   - Production Access token はこれらの権限をすべて持つため、追加の設定は不要
3. 手順2の「変数とシークレット」に `SQUARE_ACCESS_TOKEN` と `SQUARE_LOCATION_ID`（店舗 ID）を登録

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
