/**
 * 入力ページ・管理画面のリンクに付ける署名付きトークン。
 * Discord 上で本人確認できた人にだけ発行し、リンクを知っていても期限切れ・改ざんは弾く。
 */
export type LinkScope = 'submit' | 'owner';

export interface LinkClaims {
  scope: LinkScope;
  /** submit: スタッフ ID / owner: 'owner' */
  sub: string;
  /** 有効期限（UNIX 秒） */
  exp: number;
}

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function key(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function signLink(secret: string, claims: LinkClaims): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(claims)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

export async function verifyLink(secret: string, token: string, now = Date.now()): Promise<LinkClaims | null> {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify('HMAC', await key(secret), fromB64url(sig), enc.encode(body));
  } catch {
    return null;
  }
  if (!ok) return null;
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(body))) as LinkClaims;
  if (claims.exp * 1000 < now) return null;
  return claims;
}

export const DAY_SECONDS = 24 * 60 * 60;
