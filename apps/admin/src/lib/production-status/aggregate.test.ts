import { describe, expect, it, vi } from 'vitest';
import {
  aggregateProductionStatus,
  type Fetcher,
  parseBuildInfo,
  probeProject,
  summarizePinRuns,
} from './aggregate';
import type { ProductionProject } from './projects';

const MAIN = 'a'.repeat(40);
const PIN = 'b'.repeat(40);
const OLD = 'c'.repeat(40);
const NEWER = 'd'.repeat(40);
const GH = 'https://api.github.com/repos/tutur3u/platform';
const NOW = new Date('2026-11-30T12:00:00.000Z');

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const commit = (sha: string, date: string) => ({
  sha,
  commit: { committer: { date } },
});

const compare = (aheadBy: number, baseDate: string, files: unknown[] = []) => ({
  ahead_by: aheadBy,
  base_commit: { commit: { committer: { date: baseDate } } },
  files,
});

/** Never settles until aborted, like a host that accepts and stalls. */
const hang: Fetcher = (_url, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () =>
      reject(new DOMException('Aborted', 'AbortError'))
    );
  });

function router(routes: Record<string, () => Promise<Response> | Response>) {
  const calls: string[] = [];
  const fetcher: Fetcher = async (url, init) => {
    calls.push(url);
    const route = routes[url];
    if (!route) throw new TypeError(`fetch failed: ${url}`);
    if (route === (hang as unknown)) return hang(url, init);
    return route();
  };
  return { calls, fetcher };
}

const satellite = (id: string, url: string): ProductionProject => ({
  id,
  name: id,
  group: 'satellite',
  href: url,
  probe: { kind: 'build-info', url: `${url}/api/build-info` },
});

describe('parseBuildInfo', () => {
  it('reads commitHash, builtAt and version', () => {
    expect(
      parseBuildInfo({
        commitHash: MAIN,
        builtAt: '2026-11-30T06:38:31.000Z',
        version: '0.73.0',
      })
    ).toEqual({
      state: 'live',
      sha: MAIN,
      builtAt: '2026-11-30T06:38:31.000Z',
      version: '0.73.0',
    });
  });

  it('accepts the roadmap `commit` field and drops invalid dates', () => {
    expect(parseBuildInfo({ commit: PIN, builtAt: 'yesterday' })).toEqual({
      state: 'live',
      sha: PIN,
      builtAt: null,
      version: null,
    });
  });

  it('treats a short or missing SHA as no build marker', () => {
    expect(parseBuildInfo({ commitHash: 'abc123' })).toEqual({
      state: 'missing',
    });
    expect(parseBuildInfo('<html>')).toEqual({ state: 'missing' });
  });
});

describe('probeProject', () => {
  const buildInfo = {
    kind: 'build-info',
    url: 'https://x.test/api/build-info',
  } as const;

  it('reports a stalled host as unreachable after the timeout', async () => {
    const started = Date.now();
    await expect(
      probeProject(buildInfo, { fetcher: hang, probeTimeoutMs: 20 })
    ).resolves.toEqual({ state: 'unreachable' });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('reports a network failure as unreachable', async () => {
    const fetcher: Fetcher = () => Promise.reject(new TypeError('ENOTFOUND'));
    await expect(probeProject(buildInfo, { fetcher })).resolves.toEqual({
      state: 'unreachable',
    });
  });

  it('separates sign-in, missing and server failures', async () => {
    const at = (status: number) => () => Promise.resolve(json({}, status));
    await expect(
      probeProject(buildInfo, { fetcher: at(401) })
    ).resolves.toEqual({ state: 'auth_required' });
    await expect(
      probeProject(buildInfo, { fetcher: at(404) })
    ).resolves.toEqual({ state: 'missing' });
    await expect(
      probeProject(buildInfo, { fetcher: at(503) })
    ).resolves.toEqual({ state: 'unreachable' });
    await expect(
      probeProject(buildInfo, { fetcher: at(307) })
    ).resolves.toEqual({ state: 'missing' });
  });

  it('reads the family build header on any status', async () => {
    const fetcher: Fetcher = () =>
      Promise.resolve(
        new Response(null, {
          status: 307,
          headers: { 'x-tuturuuu-build': MAIN },
        })
      );
    await expect(
      probeProject(
        { kind: 'build-header', url: 'https://x.test/internal' },
        { fetcher }
      )
    ).resolves.toEqual({
      state: 'live',
      sha: MAIN,
      builtAt: null,
      version: null,
    });
  });

  it('never fetches for projects without a public identity', async () => {
    const fetcher = vi.fn<Fetcher>();
    await expect(probeProject({ kind: 'none' }, { fetcher })).resolves.toEqual({
      state: 'no_identity',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('reads the admin build in-process', async () => {
    await expect(
      probeProject(
        { kind: 'self', url: 'https://tuturuuu.com/admin/api/build-info' },
        {
          fetcher: vi.fn<Fetcher>(),
          selfBuild: () => ({ sha: PIN, builtAt: null, version: '1.0.0' }),
        }
      )
    ).resolves.toEqual({
      state: 'live',
      sha: PIN,
      builtAt: null,
      version: '1.0.0',
    });
  });
});

describe('summarizePinRuns', () => {
  it('counts the newest run per workflow and finds the migration run', () => {
    const summary = summarizePinRuns({
      workflow_runs: [
        {
          path: '.github/workflows/type-check.yaml',
          name: 'Type check',
          status: 'completed',
          conclusion: 'success',
          created_at: '2026-11-30T02:00:00Z',
        },
        {
          path: '.github/workflows/type-check.yaml',
          name: 'Type check',
          status: 'completed',
          conclusion: 'failure',
          created_at: '2026-11-30T01:00:00Z',
        },
        {
          path: '.github/workflows/unit.yaml',
          name: 'Unit',
          status: 'completed',
          conclusion: 'failure',
          created_at: '2026-11-30T02:00:00Z',
        },
        {
          path: '.github/workflows/supabase-production.yaml',
          name: 'Supabase',
          status: 'in_progress',
          conclusion: null,
          created_at: '2026-11-30T02:00:00Z',
          html_url: 'https://github.com/run/1',
        },
      ],
    });
    expect(summary).toMatchObject({
      total: 3,
      succeeded: 1,
      failed: 1,
      pending: 1,
      verdict: 'red',
      failedNames: ['Unit'],
      migrations: 'pending',
      migrationsUrl: 'https://github.com/run/1',
    });
  });

  it('is unknown with no runs and null for a broken payload', () => {
    expect(summarizePinRuns({ workflow_runs: [] })?.verdict).toBe('unknown');
    expect(summarizePinRuns({ message: 'rate limited' })).toBeNull();
  });
});

describe('aggregateProductionStatus', () => {
  const projects: ProductionProject[] = [
    satellite('tasks', 'https://tasks.test'),
    satellite('mail', 'https://mail.test'),
    satellite('calendar', 'https://calendar.test'),
    satellite('meet', 'https://meet.test'),
    { ...satellite('drive', 'https://drive.test'), held: true },
    satellite('down', 'https://down.test'),
    {
      id: 'upskii',
      name: 'Upskii',
      group: 'external',
      href: 'https://learn.upskii.test',
      probe: {
        kind: 'build-info',
        url: 'https://learn.upskii.test/api/build-info',
      },
    },
  ];

  const routes = (): Record<string, () => Response | Promise<Response>> => ({
    'https://tasks.test/api/build-info': () =>
      json({ commitHash: PIN, builtAt: '2026-11-30T06:00:00.000Z' }),
    'https://mail.test/api/build-info': () =>
      json({ commitHash: PIN, builtAt: '2026-11-30T07:00:00.000Z' }),
    'https://calendar.test/api/build-info': () =>
      json({ commitHash: OLD, builtAt: '2026-11-22T10:00:00.000Z' }),
    'https://meet.test/api/build-info': () =>
      json({ commitHash: NEWER, builtAt: '2026-11-30T08:00:00.000Z' }),
    'https://drive.test/api/build-info': () => json({ commitHash: OLD }),
    'https://learn.upskii.test/api/build-info': () =>
      json({ error: 'AUTHENTICATION_REQUIRED' }, 401),
    [`${GH}/commits/main`]: () => json(commit(MAIN, '2026-11-30T11:00:00Z')),
    [`${GH}/commits/production`]: () =>
      json(commit(PIN, '2026-11-30T06:00:00Z')),
    [`${GH}/compare/${PIN}...${MAIN}?per_page=1`]: () =>
      json(
        compare(5, '2026-11-30T06:00:00Z', [
          {
            filename: 'apps/database/supabase/migrations/20261130111000_b.sql',
            status: 'added',
          },
          {
            filename: 'apps/database/supabase/migrations/20261130070000_a.sql',
            status: 'added',
          },
          {
            filename:
              'apps/database/supabase/migrations/20261101000000_old.sql',
            status: 'modified',
          },
          { filename: 'apps/web/src/page.tsx', status: 'added' },
        ])
      ),
    [`${GH}/compare/${OLD}...${MAIN}?per_page=1`]: () =>
      json(compare(240, '2026-11-22T09:00:00Z')),
    [`${GH}/compare/${NEWER}...${MAIN}?per_page=1`]: () =>
      json(compare(2, '2026-11-30T09:00:00Z')),
    [`${GH}/actions/runs?head_sha=${PIN}&per_page=100`]: () =>
      json({
        workflow_runs: [
          {
            path: '.github/workflows/supabase-production.yaml',
            name: 'Supabase',
            status: 'completed',
            conclusion: 'success',
            created_at: '2026-11-30T07:00:00Z',
          },
        ],
      }),
  });

  it('computes drift, days behind, pin state and pending migrations', async () => {
    const { fetcher } = router(routes());
    const snapshot = await aggregateProductionStatus({
      fetcher,
      now: NOW,
      projects,
    });
    const byId = Object.fromEntries(snapshot.projects.map((p) => [p.id, p]));

    expect(snapshot.github).toBe('ok');
    expect(snapshot.mainAheadOfPin).toBe(5);
    expect(byId.tasks?.drift).toEqual({ kind: 'on_pin' });
    expect(byId.calendar?.drift).toEqual({
      kind: 'behind',
      commits: 240,
      days: 8,
      pin: 'older',
      commitAt: '2026-11-22T09:00:00Z',
    });
    expect(byId.meet?.drift).toEqual({
      kind: 'behind',
      commits: 2,
      days: 0,
      pin: 'newer',
      commitAt: '2026-11-30T09:00:00Z',
    });
    expect(byId.down?.probe).toEqual({ state: 'unreachable' });
    expect(byId.upskii?.probe).toEqual({ state: 'auth_required' });
    expect(byId.upskii?.drift).toEqual({ kind: 'not_compared' });
    expect(snapshot.pendingMigrations).toEqual([
      '20261130070000_a.sql',
      '20261130111000_b.sql',
    ]);
    expect(snapshot.pinRuns?.migrations).toBe('succeeded');
    expect(snapshot.summary).toMatchObject({
      platformTotal: 6,
      platformKnown: 5,
      onPin: 2,
      behind: 2,
      unreachable: 1,
      allOnPin: false,
      allOnPinAt: null,
      // Drive is held, so its drift does not count.
      maxDaysBehind: 8,
    });
  });

  it('reports when every platform project serves the pin', async () => {
    const pinned = routes();
    pinned['https://calendar.test/api/build-info'] = () =>
      json({ commitHash: PIN, builtAt: '2026-11-30T09:30:00.000Z' });
    pinned['https://meet.test/api/build-info'] = () =>
      json({ commitHash: PIN });
    pinned['https://drive.test/api/build-info'] = () =>
      json({ commitHash: PIN });
    const { fetcher } = router(pinned);
    const snapshot = await aggregateProductionStatus({
      fetcher,
      now: NOW,
      projects,
    });
    expect(snapshot.summary.allOnPin).toBe(true);
    expect(snapshot.summary.allOnPinAt).toBe('2026-11-30T09:30:00.000Z');
  });

  it('degrades to unknown drift when GitHub is unavailable', async () => {
    const offline = routes();
    delete offline[`${GH}/commits/main`];
    delete offline[`${GH}/commits/production`];
    const { calls, fetcher } = router(offline);
    const snapshot = await aggregateProductionStatus({
      fetcher,
      now: NOW,
      projects,
    });
    expect(snapshot.github).toBe('unavailable');
    expect(snapshot.mainAheadOfPin).toBeNull();
    expect(snapshot.pendingMigrations).toBeNull();
    expect(snapshot.projects.find((p) => p.id === 'calendar')?.drift).toEqual({
      kind: 'unknown',
    });
    expect(calls.some((url) => url.includes('/compare/'))).toBe(false);
  });

  it('sends the GitHub token only to GitHub', async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const { fetcher: inner } = router(routes());
    const fetcher: Fetcher = (url, init) => {
      seen.push({ url, auth: new Headers(init?.headers).get('authorization') });
      return inner(url, init);
    };
    await aggregateProductionStatus({
      fetcher,
      now: NOW,
      projects,
      githubToken: 'test-token',
    });
    for (const call of seen) {
      expect(call.auth).toBe(
        call.url.startsWith('https://api.github.com/')
          ? 'Bearer test-token'
          : null
      );
    }
  });

  it('bounds the whole snapshot when hosts stall', async () => {
    const stalled = routes();
    stalled['https://tasks.test/api/build-info'] = hang as never;
    const { fetcher } = router(stalled);
    const snapshot = await aggregateProductionStatus({
      fetcher,
      now: NOW,
      projects,
      probeTimeoutMs: 20,
    });
    expect(snapshot.projects.find((p) => p.id === 'tasks')?.probe).toEqual({
      state: 'unreachable',
    });
  });
});
