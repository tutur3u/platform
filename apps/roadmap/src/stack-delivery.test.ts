import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown
    ) {}
  },
}));

const [CITED, SERVED, BUILD] = ['a', 'b', 'c'].map((c) => c.repeat(40)) as [
  string,
  string,
  string,
];
const NOW = Date.parse('2026-12-16T17:17:10.000Z');
const AT = '2026-12-16T12:00:00.000Z';

const LEARN = {
  id: 'learn',
  status: 'cutOver',
  current: {
    framework: 'start',
    bundler: 'vitePlusVoid',
    hosting: 'nativeWorker',
    deployCli: 'cf',
    url: 'https://tuturuuu.com/learn',
  },
  targetUrl: 'https://tuturuuu.com/learn',
};

/** One hourly run with GitHub refusing; Learn serves `SERVED`. */
async function refreshed(parents: string[], evidence = true) {
  const data = new Map<string, unknown>([
    [
      'ledger:day:2026-12-16',
      [[SERVED, AT, 'feat: x', 'dev', 'd@e.com', parents]],
    ],
  ]);
  const kv = {
    get: (key: string) => data.get(key),
    put: (key: string, value: unknown) => void data.set(key, value),
    delete: (key: string) => data.delete(key),
    list: ({ prefix }: { prefix: string }) =>
      [...data].filter(([key]) => key.startsWith(prefix)),
  };
  vi.stubGlobal('__ROADMAP_STACK_LIVE__', {
    schema: 1,
    mode: 'probed',
    source: 'build',
    checkedAt: AT,
    main: { sha: BUILD, at: AT },
    apps: [],
  });
  vi.stubGlobal('__ROADMAP_TECH_STACK__', [LEARN]);
  vi.stubGlobal(
    '__ROADMAP_EVIDENCE__',
    evidence
      ? {
          schema: 1,
          checkedAt: AT,
          head: BUILD,
          commits: [{ sha: CITED, at: AT }],
          checks: [],
          delivery: { head: BUILD, behind: {} },
        }
      : null
  );
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.github.com')
      return new Response('{}', {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0' },
      });
    return url.pathname === '/learn/api/build-info'
      ? Response.json(
          { commitHash: SERVED },
          { headers: { server: 'cloudflare' } }
        )
      : new Response('Not Found', { status: 404 });
  });
  vi.resetModules();
  const { RoadmapActivity } = await import('./activity-object');
  const object = new RoadmapActivity(
    {
      storage: {
        kv,
        get: async (key: string) => kv.get(key),
        sync: async () => {},
        transactionSync: <T>(write: () => T) => write(),
      },
    } as never,
    { ROADMAP_REFRESH_ENABLED: 'true' }
  );
  await object.refresh(NOW - (NOW % 3_600_000) + 17 * 60_000);
  return JSON.parse((await object.readSnapshot()) ?? 'null');
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('delivery of a version released after the build', () => {
  it('is stored with the probe that read the version', async () => {
    const stored = await refreshed([BUILD]);
    expect(stored.stack.apps[0]).toMatchObject({ commit: SERVED });
    expect(stored.delivery).toEqual({ head: BUILD, behind: { [SERVED]: [] } });
  });

  it('says what the version lacks, and nothing past the ledger', async () => {
    expect((await refreshed([])).delivery.behind).toEqual({
      [SERVED]: [CITED],
    });
    expect((await refreshed(['d'.repeat(40)])).delivery.behind).toEqual({});
  });

  it('gives no answer without build evidence', async () => {
    const stored = await refreshed([BUILD], false);
    expect(stored.stack.apps[0]).toMatchObject({ commit: SERVED });
    expect(stored.delivery).toBeNull();
  });
});
