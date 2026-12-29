import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { resetDeploymentFeedCache } from '../deployments-feed/feed.server';
import inventory from './inventory.json';
import { getReleaseSchedules, resetReleaseSchedules } from './schedules.server';

const COORDINATOR = 'https://coordinator.example';
const NOTE = 'private hold note';
const calls: { method: string; url: URL; headers: Headers }[] = [];
let held = true;

const files = [
  ...new Set(
    inventory.rows.flatMap((row) =>
      [row.timer, row.workflow].flatMap((file) => file ?? [])
    )
  ),
];

function answer(url: URL): unknown {
  if (url.origin === COORDINATOR) {
    if (url.pathname === '/v1/projects')
      return {
        projects: [
          {
            id: 'calendar',
            provider: 'cloudflare',
            workflows: {
              production: ['catalog-only.yaml'],
              staging: [],
              preview: [],
            },
          },
        ],
      };
    return {
      enabled: true,
      meta: { stopped: false },
      apps: inventory.rows.flatMap((row) =>
        row.follow
          ? [
              {
                app: row.follow,
                held,
                holdReason: NOTE,
                blockedByEnv: false,
                liveDiverged: false,
              },
            ]
          : []
      ),
    };
  }
  if (url.pathname.endsWith('/actions/workflows'))
    return {
      total_count: files.length,
      workflows: files.map((file) => ({
        path: `.github/workflows/${file}`,
        state: 'active',
      })),
    };
  if (url.pathname.endsWith('/runs'))
    return {
      workflow_runs: [
        {
          id: 1,
          created_at: new Date().toISOString(),
          head_branch: 'main',
          status: 'completed',
          conclusion: 'success',
          event: 'schedule',
          display_title: 'private title',
        },
      ],
    };
  return { version: '1.0.0', latest: '1.0.0' };
}

describe('release schedules reader', () => {
  beforeEach(() => {
    calls.length = 0;
    held = true;
    resetReleaseSchedules();
    resetDeploymentFeedCache();
    vi.stubEnv('DEPLOY_COORDINATOR_ORIGIN', COORDINATOR);
    vi.stubEnv('DEPLOY_COORDINATOR_OPERATOR_TOKEN', 'operator-token'.repeat(4));
    vi.stubEnv('DEPLOYMENTS_GITHUB_READ_TOKEN', 'github-token');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        calls.push({ method: request.method, url, headers: request.headers });
        return Response.json(answer(url));
      })
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('never asks the coordinator for an environment, which would settle it', async () => {
    await getReleaseSchedules('viewer-1');
    const asked = calls
      .filter(({ url }) => url.origin === COORDINATOR)
      .map(({ url }) => url.pathname);
    expect([...new Set(asked)].sort()).toEqual([
      '/v1/main-follow/status',
      '/v1/projects',
    ]);
    expect(calls.every(({ method }) => method === 'GET')).toBe(true);
    // The catalog was understood, so its environments could have been asked.
    expect(
      calls.some(({ url }) => url.pathname.includes('/catalog-only.yaml/'))
    ).toBe(true);
  });

  it('answers each viewer from their own coordinator read', async () => {
    const calendar = async (actor: string) =>
      (await getReleaseSchedules(actor)).rows.find(
        (row) => row.id === 'web-calendar'
      );
    expect((await calendar('viewer-1'))?.reasons).toContain('app_held');
    const publicReads = () =>
      calls.filter(({ url }) => url.pathname.endsWith('/actions/workflows'))
        .length;
    const before = publicReads();
    held = false;
    expect((await calendar('viewer-2'))?.reasons).not.toContain('app_held');
    expect(publicReads()).toBe(before);
  });

  it('sends no hold note or run title on, and no key to another host', async () => {
    const body = JSON.stringify(await getReleaseSchedules('viewer-1'));
    expect(body).not.toContain(NOTE);
    expect(body).not.toContain('private title');
    const hosts = new Set(
      calls
        .filter(({ headers }) => headers.has('Authorization'))
        .map(({ url }) => url.origin)
    );
    expect([...hosts].sort()).toEqual(['https://api.github.com', COORDINATOR]);
  });
});
