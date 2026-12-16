import type { DailyTicker } from './ticker.js';

export interface Env {
  DB: D1Database;
  /** 毎朝 9:00 の日次処理を動かす目覚まし（Durable Object） */
  TICKER?: DurableObjectNamespace<DailyTicker>;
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
  /** Square のアクセストークン（未設定なら Square には送らない） */
  SQUARE_ACCESS_TOKEN?: string;
  /** シフトを登録する Square の店舗 ID */
  SQUARE_LOCATION_ID?: string;
  /** 動作確認用に Square API の向き先を変える（通常は未設定） */
  SQUARE_API_BASE?: string;
}
