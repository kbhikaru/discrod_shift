import { DAY_SECONDS, signLink } from '../auth.js';
import type { Env } from '../env.js';

const nowSec = () => Math.floor(Date.now() / 1000);

export async function submitLink(env: Env, staffId: string, month: string): Promise<string> {
  const t = await signLink(env.LINK_SIGNING_SECRET, { scope: 'submit', sub: staffId, exp: nowSec() + 21 * DAY_SECONDS });
  return `${env.PUBLIC_BASE_URL}/submit?month=${month}&t=${t}`;
}

export async function ownerLink(env: Env, path = '/owner', query: Record<string, string> = {}): Promise<string> {
  const t = await signLink(env.LINK_SIGNING_SECRET, { scope: 'owner', sub: 'owner', exp: nowSec() + 7 * DAY_SECONDS });
  const qs = new URLSearchParams({ ...query, t });
  return `${env.PUBLIC_BASE_URL}${path}?${qs}`;
}
