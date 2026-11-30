import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitHubFacts } from './github-facts';

const mocks = vi.hoisted(() => ({
  fetchRoadmapFacts: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/roadmap-core/content/tracks.ts', () => ({
  tracks: [
    {
      id: 'work',
      name: 'Work',
      summary: '',
      milestones: [
        {
          id: 'm',
          title: 'Milestone',
          deliverables: [
            {
              id: 'd',
              title: 'Item',
              prs: [1],
              app: null,
              fallback: 'planned',
            },
          ],
        },
      ],
    },
  ],
}));
vi.mock('../production-status/production-status.server', () => ({
  getProductionStatus: async () => ({
    generatedAt: '2026-11-30T12:00:00.000Z',
    github: 'ok',
    main: null,
    pin: null,
    mainAheadOfPin: null,
    pendingMigrations: null,
    pendingMigrationsTruncated: false,
    pinRuns: null,
    projects: [],
    summary: {
      platformTotal: 0,
      platformKnown: 0,
      onPin: 0,
      current: 0,
      behind: 0,
      unreachable: 0,
      allOnPin: false,
      allOnPinAt: null,
      maxDaysBehind: null,
    },
  }),
}));
vi.mock('./github-facts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./github-facts')>()),
  fetchRoadmapFacts: mocks.fetchRoadmapFacts,
}));

const ok: GitHubFacts = { state: 'ok', pulls: [], commits: [] };
const failed: GitHubFacts = {
  state: 'unavailable',
  reason: 'request_failed',
};

async function load() {
  return import('./roadmap-admin.server');
}

describe('getRoadmapAdminView facts cache', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.fetchRoadmapFacts.mockReset();
    vi.stubEnv('GITHUB_TOKEN', 'test-token');
  });

  it('never caches a failed or timed-out read and clears the in-flight promise', async () => {
    mocks.fetchRoadmapFacts
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce(ok);
    const { getRoadmapAdminView } = await load();
    expect((await getRoadmapAdminView()).view.facts).toBe('unavailable');
    expect((await getRoadmapAdminView()).view.facts).toBe('ok');
    expect(mocks.fetchRoadmapFacts).toHaveBeenCalledTimes(2);
  });

  it('caches a good read and shares one in-flight read', async () => {
    let release: (facts: GitHubFacts) => void = () => undefined;
    mocks.fetchRoadmapFacts.mockReturnValueOnce(
      new Promise<GitHubFacts>((resolve) => {
        release = resolve;
      })
    );
    const { getRoadmapAdminView } = await load();
    const first = getRoadmapAdminView();
    const second = getRoadmapAdminView();
    release(ok);
    await Promise.all([first, second]);
    await getRoadmapAdminView();
    expect(mocks.fetchRoadmapFacts).toHaveBeenCalledTimes(1);
  });

  it('never caches an HTTP 200 partial response and retries on the next view', async () => {
    const actual =
      await vi.importActual<typeof import('./github-facts')>('./github-facts');
    mocks.fetchRoadmapFacts.mockImplementation(actual.fetchRoadmapFacts);
    const bodies = [
      {
        data: { repository: { p1: null } },
        errors: [{ type: 'RESOURCE_LIMITS_EXCEEDED', message: 'limit' }],
      },
      {
        data: {
          repository: {
            p1: {
              number: 1,
              title: 'one',
              state: 'MERGED',
              mergedAt: '2026-11-29T00:00:00Z',
              url: 'https://github.com/tutur3u/platform/pull/1',
            },
          },
        },
      },
    ];
    const fetchStub = vi.fn(
      async () => new Response(JSON.stringify(bodies.shift()), { status: 200 })
    );
    vi.stubGlobal('fetch', fetchStub);
    try {
      const { getRoadmapAdminView } = await load();
      const first = await getRoadmapAdminView();
      expect(first.view.facts).toBe('unavailable');
      expect(first.view.factsReason).toBe('request_failed');
      const second = await getRoadmapAdminView();
      expect(second.view.facts).toBe('ok');
      expect(second.view.totals.live).toBe(1);
      expect(fetchStub).toHaveBeenCalledTimes(2);
      // The good read is cached: a third view makes no request.
      await getRoadmapAdminView();
      expect(fetchStub).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('passes the token by environment name only', async () => {
    mocks.fetchRoadmapFacts.mockResolvedValueOnce(ok);
    const { getRoadmapAdminView } = await load();
    await getRoadmapAdminView();
    expect(mocks.fetchRoadmapFacts.mock.calls[0]?.[0]).toMatchObject({
      token: 'test-token',
      pulls: [1],
    });
  });
});
