import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetStackCanaryMemo } from '@tuturuuu/roadmap-core/live/stack-probe.ts';

const mocks = vi.hoisted(() => ({ calls: [] as Request[] }));

// The TanStack handler stands in for the app: any request that reaches it
// is a server function that ran.
vi.mock('@tanstack/react-start/server-entry', () => ({
  default: {
    fetch: async (request: Request) => {
      mocks.calls.push(request);
      return new Response('{"dayPlan":{}}', {
        headers: { 'content-type': 'application/json' },
      });
    },
  },
}));
vi.mock('./activity-object', () => ({ RoadmapActivity: class {} }));

const { default: worker, resetStackReadMemo } = await import('./worker');
const fetchWorker = worker.fetch as unknown as (
  request: Request
) => Promise<Response>;

const SERVER_FN = 'https://tuturuuu.com/roadmap/_serverFn/day-plan';
type HeaderSet = Record<string, string>;
const call = (headers: HeaderSet, url = SERVER_FN) =>
  fetchWorker(
    new Request(url, {
      headers: { cookie: 'sb-x-auth-token=synthetic', ...headers },
    })
  );

beforeEach(() => {
  mocks.calls = [];
  resetStackCanaryMemo();
  resetStackReadMemo();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetStackCanaryMemo();
  resetStackReadMemo();
});

describe('roadmap Worker server-function origin check', () => {
  it('refuses a call from anywhere but a roadmap page, before the app runs', async () => {
    const foreign: HeaderSet[] = [
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'same-site' },
      { 'sec-fetch-site': 'none' },
      { origin: 'https://evil.example' },
      { origin: 'null' },
      { referer: 'https://mail.tuturuuu.com/' },
    ];
    for (const headers of foreign) {
      const response = await call(headers);
      expect(response.status, JSON.stringify(headers)).toBe(403);
      expect(response.headers.get('cache-control')).toBe('private,no-store');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('cross-origin-resource-policy')).toBe(
        'same-origin'
      );
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    }
    expect(mocks.calls).toEqual([]);
  });

  it('serves a same-origin call, or one without origin headers', async () => {
    const own: HeaderSet[] = [
      { 'sec-fetch-site': 'same-origin' },
      { origin: 'https://tuturuuu.com' },
      { referer: 'https://tuturuuu.com/roadmap/day-plan' },
      {},
    ];
    for (const headers of own) {
      const response = await call(headers);
      expect(response.status, JSON.stringify(headers)).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private,no-store');
    }
    expect(mocks.calls).toHaveLength(4);
  });

  it('still opens the staff page from a link on another site', async () => {
    const response = await call(
      { 'sec-fetch-site': 'cross-site' },
      'https://tuturuuu.com/roadmap/day-plan'
    );
    expect(response.status).toBe(200);
    expect(mocks.calls).toHaveLength(1);
  });
});

describe('roadmap Worker stack endpoints and route overflow', () => {
  const fetchWithEnv = worker.fetch as unknown as (
    request: Request,
    env?: unknown
  ) => Promise<Response>;

  it('answers route overflow paths with 404 without calling fetch (no self-loop)', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    const response = await fetchWithEnv(
      new Request('https://tuturuuu.com/roadmapping')
    );
    expect(response.status).toBe(404);
    expect(spy).not.toHaveBeenCalled();
  });

  it('serves /roadmap/api/stack read-only, memoizes DO reads, and validates stored payloads', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    const checkedAt = new Date().toISOString();
    let reads = 0;
    const env = {
      ROADMAP_REFRESH_ENABLED: 'true',
      ROADMAP_ACTIVITY: {
        getByName: () => ({
          readStack: async () => {
            reads += 1;
            return JSON.stringify({
              schema: 1,
              checkedAt,
              mode: 'probed',
              source: 'runtime',
              main: null,
              apps: [],
            });
          },
        }),
      },
    };
    const response = await fetchWithEnv(
      new Request('https://tuturuuu.com/roadmap/api/stack'),
      env
    );
    const second = await fetchWithEnv(
      new Request('https://tuturuuu.com/roadmap/api/stack'),
      env
    );
    expect(response.status).toBe(200);
    expect(second.status).toBe(200);
    expect(reads).toBe(1);
    expect(response.headers.get('cache-control')).toBe('private,no-store');
    expect(spy).not.toHaveBeenCalled();
    const body = (await response.json()) as {
      state: string;
      checkedAt: string;
      source: string;
    };
    expect(body).toMatchObject({
      state: 'fresh',
      checkedAt,
      source: 'runtime',
    });

    // Malformed DO payload without apps never crashes the route.
    resetStackReadMemo();
    const malformed = await fetchWithEnv(
      new Request('https://tuturuuu.com/roadmap/api/stack'),
      {
        ROADMAP_REFRESH_ENABLED: 'true',
        ROADMAP_ACTIVITY: {
          getByName: () => ({
            readStack: async () =>
              JSON.stringify({ mode: 'probed', checkedAt }),
          }),
        },
      }
    );
    expect(malformed.status).toBe(200);
    expect(((await malformed.json()) as { state: string }).state).toBe(
      'unverified'
    );
  });

  it('gates /roadmap/api/stack/probe-canary on ROADMAP_REFRESH_ENABLED and returns 200 on Workers / 502 on Vercel', async () => {
    const disabledSpy = vi.fn();
    vi.stubGlobal('fetch', disabledSpy);
    const disabled = await fetchWithEnv(
      new Request('https://tuturuuu.com/roadmap/api/stack/probe-canary'),
      { ROADMAP_REFRESH_ENABLED: 'false' }
    );
    expect(disabled.status).toBe(503);
    expect(disabledSpy).not.toHaveBeenCalled();

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ commitHash: 'a'.repeat(40) }), {
            status: 200,
            headers: {
              'content-type': 'application/json',
              server: 'cloudflare',
            },
          })
      )
    );
    const ok = await fetchWithEnv(
      new Request('https://tuturuuu.com/roadmap/api/stack/probe-canary'),
      { ROADMAP_REFRESH_ENABLED: 'true' }
    );
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { platform: string }).platform).toBe(
      'workers'
    );

    resetStackCanaryMemo();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('{}', {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'x-vercel-id': 'sin1::1',
            },
          })
      )
    );
    const bad = await fetchWithEnv(
      new Request('https://tuturuuu.com/roadmap/api/stack/probe-canary'),
      { ROADMAP_REFRESH_ENABLED: 'true' }
    );
    expect(bad.status).toBe(502);
    expect(((await bad.json()) as { platform: string }).platform).toBe(
      'vercel'
    );
  });
});
