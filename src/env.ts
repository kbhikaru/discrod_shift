export interface Env {
  DB: D1Database;
  PUBLIC_BASE_URL: string;
  DISCORD_APP_ID: string;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_BOT_TOKEN: string;
  /** オーナー（店主）の Discord ユーザー ID。管理画面・シフト案の確定はこの人だけ */
  OWNER_DISCORD_USER_ID: string;
  /** 募集・確定シフトを投稿するチャンネル */
  SHIFT_CHANNEL_ID: string;
  /** リンク署名用のランダムな文字列 */
  LINK_SIGNING_SECRET: string;
}
