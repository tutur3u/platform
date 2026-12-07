import {
  type DayPlanState,
  parseDayPlanPayload,
} from '@tuturuuu/roadmap-core/day-plan/model.ts';

/**
 * The staff Day plan read. Each view of the staff page asks the Tasks Worker
 * for the plan, carrying only the viewer's own Cookie header; Tasks decides
 * who may see it (a signed-in, confirmed @tuturuuu.com account that is a
 * member of the Tuturuuu workspace) and answers 401 or 403 before it reads
 * the plan. The roadmap holds no key, keeps no
 * copy, never writes a cookie and never learns who the viewer is: it only
 * maps Tasks' answer to what the page shows.
 *
 * The read goes to the Tasks Worker through the ROADMAP_TASKS service
 * binding, never through public zone routing. Tasks' own mount boundary
 * reduces the session to its access token, so the read can never refresh or
 * rotate the central session. Cost bounds: at most one GET per staff page
 * view and none without a Cookie header, an 8 s timeout, no retry, a
 * redirect counts as a failure, and the reply stream is cut at 512 KiB.
 * Stop switches: the ROADMAP_DAY_PLAN_URL var (it must be exactly
 * DAY_PLAN_URL), the binding, and the board id on Tasks.
 */
export interface DayPlanEnv {
  ROADMAP_DAY_PLAN_URL?: string;
  ROADMAP_TASKS?: { fetch(request: Request): Promise<Response> };
}

/** The one call the read makes: the Tasks service binding's fetch. */
export type DayPlanFetch = (request: Request) => Promise<Response>;

export const DAY_PLAN_TIMEOUT_MS = 8_000;
export const DAY_PLAN_MAX_BYTES = 512 * 1024;

/**
 * The only URL the read may use. Tasks isolates a session only on its mounted
 * path, so a root or staging Tasks host could refresh the session and rotate
 * the refresh token in a reply the roadmap drops.
 */
export const DAY_PLAN_URL =
  'https://tuturuuu.com/tasks/api/v1/roadmap/day-plan';

export function dayPlanSource(env: DayPlanEnv) {
  const tasks = env.ROADMAP_TASKS;
  if (env.ROADMAP_DAY_PLAN_URL !== DAY_PLAN_URL) return null;
  if (typeof tasks?.fetch !== 'function') return null;
  const url = new URL(DAY_PLAN_URL);
  const fetcher: DayPlanFetch = (request) => tasks.fetch(request);
  return { url: url.toString(), fetcher };
}

/** The reply body as text, cancelled as soon as it passes the byte cap. */
async function readCapped(response: Response) {
  if (
    Number(response.headers.get('content-length') ?? 0) > DAY_PLAN_MAX_BYTES
  ) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Day plan reply too large');
  }
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > DAY_PLAN_MAX_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error('Day plan reply too large');
    }
    chunks.push(value);
  }
  const all = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** What the staff page shows for this viewer; never throws. */
export async function readStaffDayPlan({
  env,
  cookie,
  now,
}: {
  env: DayPlanEnv;
  /** The viewer's Cookie header, passed through unread. */
  cookie: string | null;
  now: number;
}): Promise<DayPlanState> {
  // No cookie, no session: Tasks would only answer 401.
  if (!cookie) return { kind: 'signin' };
  const source = dayPlanSource(env);
  if (!source) return { kind: 'unavailable' };
  try {
    // Workers accept only follow or manual; manual keeps a redirect a
    // failure (3xx is not ok) instead of a second request.
    const response = await source.fetcher(
      new Request(source.url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(DAY_PLAN_TIMEOUT_MS),
        headers: {
          accept: 'application/json',
          cookie,
          'user-agent': 'tuturuuu-roadmap',
        },
      })
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401) return { kind: 'signin' };
      // A staff account that still owes its second factor signs in again.
      if (
        response.status === 403 &&
        response.headers.get('x-tuturuuu-auth-assurance') === 'required'
      )
        return { kind: 'signin' };
      if (response.status === 403) return { kind: 'forbidden' };
      throw new Error(`Day plan read failed: ${response.status}`);
    }
    const items = parseDayPlanPayload(JSON.parse(await readCapped(response)));
    if (!items) throw new Error('Day plan reply malformed');
    return {
      kind: 'ready',
      plan: { items, savedAt: new Date(now).toISOString() },
    };
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'roadmap.dayplan.failed',
        message: error instanceof Error ? error.message : 'unknown',
      })
    );
    return { kind: 'unavailable' };
  }
}
