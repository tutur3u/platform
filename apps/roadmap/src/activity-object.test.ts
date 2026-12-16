import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown
    ) {}
  },
}));

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-16T17:17:10.000Z');
const OLD = { sha: 'a'.repeat(40), at: '2026-12-16T09:46:27.000Z' };
const BUILT = { sha: 'b'.repeat(40), at: '2026-12-16T16:29:46.000Z' };
const HEAD = { sha: 'c'.repeat(40), at: '2026-12-16T17:05:00.000Z' };

const stack = (main: typeof OLD, source: 'build' | 'runtime') => ({
  schema: 1,
  mode: 'probed',
  source,
  checkedAt: main.at,
  main,
  apps: [],
});

/** The synchronous and asynchronous storage views share one map. */
function storage(seed: Record<string, unknown>) {
  const data = new Map(Object.entries(structuredClone(seed)));
  const kv = {
    get: (key: string) => structuredClone(data.get(key)),
    put: (key: string, value: unknown) =>
      void data.set(key, structuredClone(value)),
    delete: (key: string) => data.delete(key),
    list: ({ prefix }: { prefix: string }) =>
      [...data].filter(([key]) => key.startsWith(prefix)),
  };
  return {
    kv,
    get: async (key: string) => kv.get(key),
    sync: async () => {},
    transactionSync: <T>(write: () => T) => write(),
  };
}

const refused = () =>
  new Response('{}', {
    status: 403,
    headers: { 'x-ratelimit-remaining': '0' },
  });

const row = ({ sha, at }: typeof OLD) => ({
  sha,
  commit: {
    message: 'feat(tasks): ship a change',
    committer: { date: at },
    author: { email: 'dev@example.com' },
  },
  author: { login: 'dev' },
  parents: [],
});

/** Learn serves `OLD`, so its distance from the recorded main is checkable. */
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

type GitHub = (url: URL) => Response;

/** A Durable Object holding `OLD`; each call runs one hourly slot at :17. */
async function activity(buildMain: typeof OLD) {
  vi.stubGlobal('__ROADMAP_STACK_LIVE__', stack(buildMain, 'build'));
  vi.stubGlobal('__ROADMAP_TECH_STACK__', [LEARN]);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.resetModules();
  const { RoadmapActivity } = await import('./activity-object');
  const object = new RoadmapActivity(
    { storage: storage({ stack: stack(OLD, 'runtime') }) } as never,
    { ROADMAP_REFRESH_ENABLED: 'true' }
  );
  return async (now: number, github: GitHub) => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.hostname === 'api.github.com') return github(url);
      return url.pathname === '/learn/api/build-info'
        ? Response.json(
            { commitHash: OLD.sha },
            { headers: { server: 'cloudflare' } }
          )
        : new Response('Not Found', { status: 404 });
    });
    await object.refresh(now - (now % HOUR) + 17 * 60_000);
    const stored = JSON.parse((await object.readSnapshot()) ?? 'null');
    expect(stored.live, 'GitHub refused this run').toBeUndefined();
    expect(stored.stack.source).toBe('runtime');
    const [learn] = stored.stack.apps;
    expect(learn).toMatchObject({ id: 'learn', commit: OLD.sha });
    return { main: stored.stack.main, behindBy: learn.behindBy };
  };
}

/** Serves main and its commit pages; refuses later pages and pull requests. */
const walk =
  (commits: (typeof OLD)[], more = false): GitHub =>
  (url) => {
    if (url.pathname.endsWith('/commits/main'))
      return Response.json(row(commits[0]!));
    if (
      url.pathname.endsWith('/commits') &&
      url.searchParams.get('page') === '1'
    )
      return Response.json(commits.map(row), {
        headers: more ? { link: '<next>; rel="next"' } : {},
      });
    return refused();
  };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('main when GitHub refuses the hourly read', () => {
  it('takes the build’s main over an older stored one', async () => {
    const refresh = await activity(BUILT);
    expect(await refresh(NOW, refused)).toEqual({
      main: BUILT,
      behindBy: null,
    });
  });

  it('counts from the head its walk reached before pull requests were refused', async () => {
    const refresh = await activity(BUILT);
    expect(await refresh(NOW, walk([HEAD, BUILT, OLD]))).toEqual({
      main: HEAD,
      behindBy: 2,
    });
  });

  it('keeps the stored main when the build’s is older', async () => {
    const older = { sha: 'd'.repeat(40), at: '2026-12-15T00:00:00.000Z' };
    const refresh = await activity(older);
    expect(await refresh(NOW, refused)).toEqual({ main: OLD, behindBy: 0 });
  });

  it('gives no count across the gap an unfinished walk leaves', async () => {
    const refresh = await activity(BUILT);
    await refresh(NOW - HOUR, walk([OLD]));
    // Page 1 stores the build's main; the commits between it and OLD are on
    // the refused page 2.
    expect(await refresh(NOW, walk([HEAD, BUILT], true))).toEqual({
      main: BUILT,
      behindBy: null,
    });
  });
});
