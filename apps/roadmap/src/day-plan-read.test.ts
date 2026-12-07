import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAY_PLAN_MAX_BYTES, readStaffDayPlan } from './day-plan-read';

const NOW = Date.parse('2026-12-07T05:17:00Z');
const URL_ = 'https://tuturuuu.com/tasks/api/v1/roadmap/day-plan';
const COOKIE = 'sb-x-auth-token=base64-abc; NEXT_LOCALE=vi';
const ITEM = {
  date: '2026-12-07',
  title: 'Mail search filters',
  owner: { name: 'Bảo', initials: 'B' },
  status: 'planned',
  progress: 0,
  due: null,
  key: 'GH-422',
  url: 'https://tuturuuu.com/tasks/internal/tasks/11111111-2222-4333-8444-555555555555',
};

const reply = (body: unknown, init?: ResponseInit) =>
  vi.fn(async (_request: Request) => new Response(JSON.stringify(body), init));

/** The environment with a Tasks service binding answering through `fetch`. */
const bound = (fetch: (request: Request) => Promise<Response>) => ({
  ROADMAP_DAY_PLAN_URL: URL_,
  ROADMAP_TASKS: { fetch },
});

const read = (
  fetch: (request: Request) => Promise<Response>,
  cookie: string | null = COOKIE
) => readStaffDayPlan({ env: bound(fetch), cookie, now: NOW });

/** A reply streamed in chunks with no content-length. */
function streamed(parts: string[]) {
  const encoder = new TextEncoder();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const part = parts.shift();
      if (part === undefined) controller.close();
      else controller.enqueue(encoder.encode(part));
    },
    cancel() {
      cancelled = true;
    },
  });
  return {
    fetch: vi.fn(async (_request: Request) => new Response(body)),
    cancelled: () => cancelled,
  };
}

afterEach(() => vi.restoreAllMocks());

describe('readStaffDayPlan', () => {
  it('asks Tasks once through the binding with only the viewer cookie', async () => {
    const fetch = reply({ items: [ITEM], extra: 'x' });
    expect(await read(fetch)).toEqual({
      kind: 'ready',
      plan: { items: [ITEM], savedAt: new Date(NOW).toISOString() },
    });
    expect(fetch).toHaveBeenCalledOnce();
    const request = fetch.mock.calls[0]?.[0] as Request;
    expect(request.url).toBe(URL_);
    expect(request.method).toBe('GET');
    expect(request.redirect).toBe('manual');
    expect(request.signal).toBeInstanceOf(AbortSignal);
    expect([...request.headers.keys()].sort()).toEqual([
      'accept',
      'cookie',
      'user-agent',
    ]);
    expect(request.headers.get('cookie')).toBe(COOKIE);
    expect(request.headers.has('authorization')).toBe(false);
  });

  it('asks for sign-in without calling Tasks when there is no cookie', async () => {
    const fetch = reply({ items: [ITEM] });
    expect(await read(fetch, null)).toEqual({ kind: 'signin' });
    expect(await read(fetch, '')).toEqual({ kind: 'signin' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('maps 401 to sign-in and 403 to refusal, with no plan', async () => {
    expect(await read(reply({ error: 'x' }, { status: 401 }))).toEqual({
      kind: 'signin',
    });
    expect(await read(reply({ items: [ITEM] }, { status: 403 }))).toEqual({
      kind: 'forbidden',
    });
  });

  it('asks a staff account that still owes its second factor to sign in', async () => {
    const mfa = reply(
      { error: 'MFA_REQUIRED' },
      { status: 403, headers: { 'x-tuturuuu-auth-assurance': 'required' } }
    );
    expect(await read(mfa)).toEqual({ kind: 'signin' });
  });

  it('stays off without the exact mounted Tasks URL or the binding', async () => {
    const fetch = reply({ items: [ITEM] });
    for (const url of [
      undefined,
      '',
      'nope',
      'http://tuturuuu.com/tasks/api/v1/roadmap/day-plan',
      // Root and staging Tasks hosts would refresh the session.
      'https://tasks.tuturuuu.com/api/v1/roadmap/day-plan',
      'https://staging.tuturuuu.com/tasks/api/v1/roadmap/day-plan',
      'https://tuturuuu.com.evil.com/tasks/api/v1/roadmap/day-plan',
      'https://u:p@tuturuuu.com/tasks/api/v1/roadmap/day-plan',
      `${URL_}?x=1`,
      `${URL_}#x`,
      `${URL_}/`,
      'https://tuturuuu.com/tasks/api/v1/roadmap/other',
    ]) {
      const env = { ROADMAP_DAY_PLAN_URL: url, ROADMAP_TASKS: { fetch } };
      expect(await readStaffDayPlan({ env, cookie: COOKIE, now: NOW })).toEqual(
        { kind: 'unavailable' }
      );
    }
    expect(
      await readStaffDayPlan({
        env: { ROADMAP_DAY_PLAN_URL: URL_ },
        cookie: COOKIE,
        now: NOW,
      })
    ).toEqual({ kind: 'unavailable' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows nothing when a read fails, redirects, is oversized or malformed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const fetch of [
      reply({ error: 'x' }, { status: 500 }),
      reply({ error: 'x' }, { status: 503 }),
      reply(null, {
        status: 302,
        headers: { location: 'https://example.com/' },
      }),
      reply('x'.repeat(DAY_PLAN_MAX_BYTES + 1)),
      reply({ items: 'nope' }),
      vi.fn(async (_request: Request): Promise<Response> => {
        throw new Error('timeout');
      }),
    ]) {
      expect(await read(fetch)).toEqual({ kind: 'unavailable' });
      expect(fetch).toHaveBeenCalledOnce();
    }
  });

  it('keeps only valid items with their Day plan fields', async () => {
    const result = await read(
      reply({ items: [{ ...ITEM, email: 'a@b.c', user_id: 'u' }, { bad: 1 }] })
    );
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    expect(result.plan.items).toEqual([ITEM]);
    expect(Object.keys(result.plan.items[0] ?? {}).sort()).toEqual([
      'date',
      'due',
      'key',
      'owner',
      'progress',
      'status',
      'title',
      'url',
    ]);
  });

  it('cuts a chunked reply with no length at the byte cap', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const chunk = 'x'.repeat(64 * 1024);
    const tasks = streamed(Array.from({ length: 20 }, () => chunk));
    expect(await read(tasks.fetch)).toEqual({ kind: 'unavailable' });
    expect(tasks.cancelled()).toBe(true);
  });

  it('counts the cap in bytes, so multi-byte text cannot slip past it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Under the cap in UTF-16 units, over it in UTF-8 bytes.
    const title = 'ạ'.repeat(Math.ceil(DAY_PLAN_MAX_BYTES / 2.5));
    expect(title.length).toBeLessThan(DAY_PLAN_MAX_BYTES);
    const tasks = streamed([JSON.stringify({ items: [{ ...ITEM, title }] })]);
    expect(await read(tasks.fetch)).toEqual({ kind: 'unavailable' });
  });

  it('refuses a declared oversize reply without reading it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tasks = streamed(['{"items":[]}']);
    const fetch = vi.fn(async (request: Request) => {
      const upstream = await tasks.fetch(request);
      return new Response(upstream.body, {
        headers: { 'content-length': String(DAY_PLAN_MAX_BYTES + 1) },
      });
    });
    expect(await read(fetch)).toEqual({ kind: 'unavailable' });
    expect(tasks.cancelled()).toBe(true);
  });

  it('reads a chunked reply under the cap', async () => {
    const json = JSON.stringify({ items: [ITEM] });
    const tasks = streamed([json.slice(0, 10), json.slice(10)]);
    const result = await read(tasks.fetch);
    expect(result.kind === 'ready' && result.plan.items).toEqual([ITEM]);
  });
});
