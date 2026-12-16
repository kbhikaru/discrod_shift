/** Square API（Labor: Scheduled Shifts / Team）の最小クライアント */

export interface ShiftDetails {
  team_member_id?: string;
  location_id: string;
  job_id: string;
  start_at: string;
  end_at: string;
  notes?: string;
  is_deleted?: boolean;
}

export interface ScheduledShift {
  id: string;
  version: number;
  draft_shift_details: ShiftDetails;
  published_shift_details?: ShiftDetails;
}

export interface TeamMember {
  id: string;
  name: string;
  isOwner: boolean;
  jobId: string | null;
}

/** sync から使う操作。テストでは偽物に差し替える */
export interface SquareApi {
  getShift(id: string): Promise<ScheduledShift | null>;
  createShift(idempotencyKey: string, details: ShiftDetails): Promise<ScheduledShift>;
  updateShift(id: string, version: number, details: Partial<ShiftDetails>): Promise<ScheduledShift>;
  /** 戻り値: id → 公開後のバージョン（削除したものは含まれない場合がある） */
  bulkPublish(versions: Record<string, number>): Promise<Record<string, number>>;
  listTeamMembers(): Promise<TeamMember[]>;
}

export class SquareError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const SQUARE_VERSION = '2025-10-16';

export class SquareClient implements SquareApi {
  constructor(
    private readonly token: string,
    private readonly baseUrl = 'https://connect.squareup.com',
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Square-Version': SQUARE_VERSION,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as T & { errors?: { code: string; detail?: string }[] };
    if (!res.ok) {
      const detail = json.errors?.map((e) => e.detail ?? e.code).join(' / ') ?? res.statusText;
      throw new SquareError(res.status, `Square API ${method} ${path} failed (${res.status}): ${detail}`);
    }
    return json;
  }

  async getShift(id: string): Promise<ScheduledShift | null> {
    try {
      const r = await this.call<{ scheduled_shift: ScheduledShift }>('GET', `/v2/labor/scheduled-shifts/${id}`);
      return r.scheduled_shift;
    } catch (e) {
      if (e instanceof SquareError && e.status === 404) return null;
      throw e;
    }
  }

  async createShift(idempotencyKey: string, details: ShiftDetails): Promise<ScheduledShift> {
    const r = await this.call<{ scheduled_shift: ScheduledShift }>('POST', '/v2/labor/scheduled-shifts', {
      idempotency_key: idempotencyKey,
      scheduled_shift: { draft_shift_details: details },
    });
    return r.scheduled_shift;
  }

  async updateShift(id: string, version: number, details: Partial<ShiftDetails>): Promise<ScheduledShift> {
    const r = await this.call<{ scheduled_shift: ScheduledShift }>('PUT', `/v2/labor/scheduled-shifts/${id}`, {
      scheduled_shift: { version, draft_shift_details: details },
    });
    return r.scheduled_shift;
  }

  async bulkPublish(versions: Record<string, number>): Promise<Record<string, number>> {
    const r = await this.call<{
      responses?: Record<string, { scheduled_shift?: ScheduledShift; errors?: { detail?: string; code: string }[] }>;
    }>('POST', '/v2/labor/scheduled-shifts/bulk-publish', {
      scheduled_shifts: Object.fromEntries(Object.entries(versions).map(([id, version]) => [id, { version }])),
    });
    const out: Record<string, number> = {};
    const errors: string[] = [];
    for (const [id, resp] of Object.entries(r.responses ?? {})) {
      if (resp.errors?.length) errors.push(`${id}: ${resp.errors.map((e) => e.detail ?? e.code).join(' / ')}`);
      else if (resp.scheduled_shift) out[id] = resp.scheduled_shift.version;
    }
    if (errors.length) throw new SquareError(400, `Square の公開に失敗したシフトがあります: ${errors.join('; ')}`);
    return out;
  }

  async listTeamMembers(): Promise<TeamMember[]> {
    const members: TeamMember[] = [];
    let cursor: string | undefined;
    do {
      const r = await this.call<{
        team_members?: {
          id: string;
          given_name?: string;
          family_name?: string;
          is_owner?: boolean;
          wage_setting?: { job_assignments?: { job_id?: string }[] };
        }[];
        cursor?: string;
      }>('POST', '/v2/team-members/search', { query: { filter: { status: 'ACTIVE' } }, limit: 100, cursor });
      for (const m of r.team_members ?? []) {
        members.push({
          id: m.id,
          name: [m.family_name, m.given_name].filter(Boolean).join(' ') || m.id,
          isOwner: !!m.is_owner,
          jobId: m.wage_setting?.job_assignments?.[0]?.job_id ?? null,
        });
      }
      cursor = r.cursor;
    } while (cursor);
    return members;
  }
}
