import { verifyLink, type LinkClaims } from './auth.js';
import * as db from './db.js';
import { registerCommands } from './discord/api.js';
import { COMMANDS } from './discord/commands.js';
import { handleInteraction } from './discord/interactions.js';
import { verifyDiscordRequest } from './discord/verify.js';
import type { Env } from './env.js';
import { isMonth, nextMonth, todayJst } from './flow/dates.js';
import { findOpenGaps, gapCandidates } from './flow/gaps.js';
import {
  generateDraft,
  maybeAutoGenerate,
  openCollection,
  publish,
  PublishError,
  remindUnsubmitted,
  runDaily,
} from './flow/period.js';
import { errorPage } from './pages/html.js';
import { awayPage, homePage, reviewPage, settingsPage, staffPage } from './pages/owner.js';
import { monthDays, submitPage } from './pages/submit.js';
import type { TimeRange } from './scheduler/types.js';
import { listSquareMembers } from './square/index.js';
import { ensureTicker } from './ticker.js';
import { loadSettings, saveSettings, toStoreSettings, type AppSettings } from './settings.js';

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const jsonError = (status: number, error: string) => Response.json({ error }, { status });

async function claimsFrom(env: Env, url: URL, scope: LinkClaims['scope']): Promise<LinkClaims> {
  const t = url.searchParams.get('t');
  const claims = t ? await verifyLink(env.LINK_SIGNING_SECRET, t) : null;
  if (!claims || claims.scope !== scope) {
    throw new HttpError(401, 'リンクの有効期限が切れているか、正しくありません。Discord でもう一度コマンドを実行してください。');
  }
  return claims;
}

function monthParam(v: unknown): string {
  if (typeof v !== 'string' || !isMonth(v)) throw new HttpError(400, '月の指定が正しくありません');
  return v;
}

function dateParam(v: unknown): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(400, '日付の指定が正しくありません');
  return v;
}

function rangeParam(start: unknown, end: unknown): TimeRange {
  const s = Number(start);
  const e = Number(end);
  if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e > 24 * 60 || e <= s) {
    throw new HttpError(400, '時間の指定が正しくありません（終わりは始まりより後にしてください）');
  }
  return { start: s, end: e };
}

const optNum = (v: unknown): number | undefined => (v === '' || v === null || v === undefined ? undefined : Number(v));
const optStr = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

async function storeSettings(env: Env) {
  const [settings, closed] = await Promise.all([loadSettings(env.DB), db.listClosedDates(env.DB)]);
  return toStoreSettings(settings, closed.map((c) => c.date));
}

// ---------------- ページ ----------------

async function handlePage(env: Env, url: URL): Promise<Response> {
  const path = url.pathname;
  const token = url.searchParams.get('t') ?? '';

  if (path === '/submit') {
    const claims = await claimsFrom(env, url, 'submit');
    const month = monthParam(url.searchParams.get('month'));
    const staff = await db.getStaff(env.DB, claims.sub);
    if (!staff || !staff.active) throw new HttpError(403, 'スタッフ登録が見つかりません。店主に確認してください。');
    const [store, availability, submitted, status] = await Promise.all([
      storeSettings(env),
      db.getAvailability(env.DB, month),
      db.submittedStaffIds(env.DB, month),
      db.getPeriod(env.DB, month),
    ]);
    if (!status) throw new HttpError(404, 'この月の募集はありません。');
    return submitPage({
      staffName: staff.name,
      month,
      days: monthDays(month, store),
      entries: availability[staff.id] ?? {},
      submitted: submitted.has(staff.id),
      editable: status === 'collecting',
    });
  }

  if (!path.startsWith('/owner')) throw new HttpError(404, 'ページが見つかりません');
  await claimsFrom(env, url, 'owner');

  if (path === '/owner') {
    const open = await db.latestOpenPeriod(env.DB);
    const staff = await db.listStaff(env.DB, true);
    const done = open ? await db.submittedStaffIds(env.DB, open.month) : new Set<string>();
    return homePage({
      token,
      open,
      submitted: staff.filter((s) => done.has(s.id)).map((s) => s.name),
      unsubmitted: staff.filter((s) => !done.has(s.id)).map((s) => s.name),
      pendingCount: (await db.listPendingMembers(env.DB)).length,
      nextMonth: nextMonth(todayJst()),
    });
  }
  if (path === '/owner/staff') {
    return staffPage({
      token,
      staff: await db.listStaff(env.DB),
      pending: await db.listPendingMembers(env.DB),
      squareMembers: await listSquareMembers(env),
    });
  }
  if (path === '/owner/settings') {
    return settingsPage({
      token,
      settings: await loadSettings(env.DB),
      closedDates: await db.listClosedDates(env.DB),
      squareMembers: await listSquareMembers(env),
    });
  }

  const month = await resolveMonth(env, url.searchParams.get('month'));
  if (path === '/owner/away') {
    return awayPage({
      token,
      month,
      days: monthDays(month, await storeSettings(env)),
      away: await db.getOwnerAwayDates(env.DB, month),
    });
  }
  if (path === '/owner/review') return review(env, token, month);
  throw new HttpError(404, 'ページが見つかりません');
}

async function resolveMonth(env: Env, m: string | null): Promise<string> {
  if (isMonth(m)) return m;
  return (await db.latestOpenPeriod(env.DB))?.month ?? nextMonth(todayJst());
}

async function review(env: Env, token: string, month: string): Promise<Response> {
  const [status, store, shifts, closures, staff, availability, ownerAway] = await Promise.all([
    db.getPeriod(env.DB, month),
    storeSettings(env),
    db.listShifts(env.DB, month),
    db.listClosures(env.DB, month),
    db.listStaff(env.DB),
    db.getAvailability(env.DB, month),
    db.getOwnerAwayDates(env.DB, month),
  ]);
  const names = new Map(staff.filter((s) => s.active).map((s) => [s.id, s.name]));
  const away = new Set(ownerAway);
  const gaps = findOpenGaps(month, store, shifts, closures).map((g) => ({
    ...g,
    ownerAway: away.has(g.date),
    candidates: gapCandidates(
      g,
      availability,
      names,
      new Set(shifts.filter((s) => s.date === g.date && s.staffId).map((s) => s.staffId!)),
    ),
  }));
  const summary = staff
    .map((s) => {
      const mine = shifts.filter((x) => x.staffId === s.id);
      const minutes = mine.reduce((a, x) => a + x.end - x.start, 0);
      return {
        name: s.name,
        hours: minutes / 60,
        days: new Set(mine.map((x) => x.date)).size,
        wage: s.hourlyWage === undefined ? null : Math.round((minutes / 60) * s.hourlyWage),
      };
    })
    .filter((s) => s.hours > 0);
  const ownerShifts = shifts.filter((x) => !x.staffId);
  const ownerMinutes = ownerShifts.reduce((a, x) => a + x.end - x.start, 0);
  if (ownerMinutes) {
    summary.push({ name: '店主', hours: ownerMinutes / 60, days: new Set(ownerShifts.map((x) => x.date)).size, wage: null });
  }

  return reviewPage({ token, month, status, days: monthDays(month, store), shifts, closures, gaps, staff, ownerAway, summary });
}

// ---------------- API ----------------

async function handleApi(env: Env, url: URL, body: Record<string, unknown>, ctx: ExecutionContext): Promise<Response> {
  const path = url.pathname;

  if (path === '/api/submit') {
    const claims = await claimsFrom(env, url, 'submit');
    const month = monthParam(body.month);
    if ((await db.getPeriod(env.DB, month)) !== 'collecting') throw new HttpError(409, 'この月の受付は終了しています');
    const store = await storeSettings(env);
    const days = new Map(monthDays(month, store).map((d) => [d.date, d.hours]));
    const entries: Record<string, TimeRange> = {};
    for (const [date, r] of Object.entries((body.entries ?? {}) as Record<string, { start: unknown; end: unknown }>)) {
      const hours = days.get(date);
      if (!hours) continue; // 月外・休業日は無視
      const range = rangeParam(r.start, r.end);
      entries[date] = { start: Math.max(range.start, hours.start), end: Math.min(range.end, hours.end) };
    }
    await db.saveAvailability(env.DB, claims.sub, month, entries);
    ctx.waitUntil(maybeAutoGenerate(env, month).catch((e) => console.error('auto generate failed', e)));
    return Response.json({ ok: true });
  }

  if (!path.startsWith('/api/owner/')) throw new HttpError(404, 'not found');
  await claimsFrom(env, url, 'owner');
  const action = path.slice('/api/owner/'.length);

  switch (action) {
    case 'open': {
      const month = monthParam(body.month);
      const settings = await loadSettings(env.DB);
      if (!(await openCollection(env, month, settings.deadlineDay))) throw new HttpError(409, 'この月の募集はすでにあります');
      return Response.json({ ok: true });
    }
    case 'remind':
      return Response.json({ reminded: await remindUnsubmitted(env, monthParam(body.month)) });
    case 'generate':
      return Response.json(await generateDraft(env, monthParam(body.month)));
    case 'publish':
      return Response.json(await publish(env, monthParam(body.month)));
    case 'away':
      await db.saveOwnerAwayDates(env.DB, monthParam(body.month), ((body.dates ?? []) as unknown[]).map(dateParam));
      return Response.json({ ok: true });
    case 'staff': {
      const name = optStr(body.name);
      if (!name) throw new HttpError(400, '名前を入力してください');
      if (body.role !== 'main' && body.role !== 'sub') throw new HttpError(400, '役割が正しくありません');
      const discordUserId = optStr(body.discordUserId);
      const id = optStr(body.id) ?? crypto.randomUUID().slice(0, 8);
      if (discordUserId) {
        const other = await db.findStaffByDiscord(env.DB, discordUserId);
        if (other && other.id !== id) throw new HttpError(409, `この Discord ユーザーはすでに「${other.name}」として登録されています`);
      }
      await db.upsertStaff(env.DB, {
        id,
        name,
        role: body.role,
        priority: Number(body.priority) || 1,
        active: body.active !== '0',
        discordUserId,
        squareTeamMemberId: optStr(body.squareTeamMemberId),
        weeklyMaxHours: optNum(body.weeklyMaxHours),
        weeklyMinHours: optNum(body.weeklyMinHours),
        maxDaysPerWeek: optNum(body.maxDaysPerWeek),
        maxConsecutiveDays: optNum(body.maxConsecutiveDays),
        hourlyWage: optNum(body.hourlyWage),
      });
      return Response.json({ ok: true });
    }
    case 'pending/delete':
      await db.removePendingMember(env.DB, String(body.discordUserId));
      return Response.json({ ok: true });
    case 'settings':
      try {
        // 画面から送られなかった項目は今の値を引き継ぐ
        await saveSettings(env.DB, { ...(await loadSettings(env.DB)), ...(body as Partial<AppSettings>) });
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
      return Response.json({ ok: true });
    case 'closed':
      await db.addClosedDate(env.DB, dateParam(body.date), optStr(body.note));
      return Response.json({ ok: true });
    case 'closed/delete':
      await db.removeClosedDate(env.DB, dateParam(body.date));
      return Response.json({ ok: true });
    case 'shift/add': {
      const r = rangeParam(body.start, body.end);
      await db.addShift(env.DB, monthParam(body.month), { date: dateParam(body.date), staffId: optStr(body.staffId), ...r });
      return Response.json({ ok: true });
    }
    case 'shift/update':
      await db.updateShift(env.DB, Number(body.id), { staffId: optStr(body.staffId), ...rangeParam(body.start, body.end) });
      return Response.json({ ok: true });
    case 'shift/delete':
      await db.deleteShift(env.DB, Number(body.id));
      return Response.json({ ok: true });
    case 'closure/add':
      await db.addClosure(env.DB, monthParam(body.month), { date: dateParam(body.date), ...rangeParam(body.start, body.end) });
      return Response.json({ ok: true });
    case 'closure/delete':
      await db.deleteClosure(env.DB, Number(body.id));
      return Response.json({ ok: true });
    default:
      throw new HttpError(404, 'not found');
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    ctx.waitUntil(ensureTicker(env));
    try {
      if (url.pathname === '/interactions' && request.method === 'POST') {
        const raw = await request.text();
        const ok = await verifyDiscordRequest(
          env.DISCORD_PUBLIC_KEY,
          request.headers.get('X-Signature-Ed25519'),
          request.headers.get('X-Signature-Timestamp'),
          raw,
        );
        if (!ok) {
          console.warn('interaction: invalid signature');
          return new Response('invalid request signature', { status: 401 });
        }
        const interaction = JSON.parse(raw);
        console.log('interaction', interaction.type, interaction.data?.name ?? interaction.data?.custom_id ?? '');
        const res = await handleInteraction(env, interaction, ctx);
        console.log('interaction reply', res.status);
        return res;
      }
      if (url.pathname.startsWith('/api/') && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        return await handleApi(env, url, body, ctx);
      }
      if (request.method === 'GET') return await handlePage(env, url);
      return new Response('method not allowed', { status: 405 });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : e instanceof PublishError ? 409 : 500;
      const message = e instanceof HttpError || e instanceof PublishError ? e.message : 'サーバーでエラーが発生しました';
      if (status === 500) console.error(e);
      return url.pathname.startsWith('/api/') ? jsonError(status, message) : errorPage(message, status);
    }
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runDaily(env).then((log) => console.log('daily', log)));
    ctx.waitUntil(registerCommands(env, Object.values(COMMANDS)));
  },
} satisfies ExportedHandler<Env>;

export { DailyTicker } from './ticker.js';
