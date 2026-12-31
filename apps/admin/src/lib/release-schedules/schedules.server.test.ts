import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { resetDeploymentFeedCache } from '../deployments-feed/feed.server';
import inventory from './inventory.json';
import { getReleaseSchedules, resetReleaseSchedules } from './schedules.server';

const COORDINATOR = 'https://coordinator.example';
const START = Date.parse('2026-12-29T07:10:00Z');
const NOTE = 'private hold note';
const calls: { method: string; url: URL; headers: Headers }[] = [];
let held = true;
let catalog = true;
let cloudflare: 'ok' | 'down' = 'ok';
let served = 'a'.repeat(40);
let servedAt = '';
let hold: { path: string; until: Promise<void> } | null = null;
const worker = 'tuturuuu-teach';

let writtenAt = '';
const startedAt = () =>
  new Date(Date.parse(writtenAt) - 50 * 60_000).toISOString();
const statusFile = () => ({
  schema: 1,
  writtenAt,
  webTimer: { enabled: true, leftOut: [] },
  workflows: Object.fromEntries(
    [
      ...new Set(
        inventory.rows.flatMap((row) =>
          [
            row.timer,
            row.workflow,
            ...(row.also ?? []).map(({ workflow }) => workflow),
          ].flatMap((file) => file ?? [])
        )
      ),
    ].map((file) => [
      file,
      {
        state: 'active',
        // '^' stands for every run of the web timer.
        patterns: [
          '^',
          ...inventory.rows.flatMap((row) => [
            ...(row.runs ? [row.runs] : []),
            ...(row.also ?? []).map(({ runs }) => runs),
          ]),
        ],
        runs: [
          {
            id: 1,
            // 06:20 UTC: soon after the start of every timer read here.
            at: startedAt(),
            created: startedAt(),
            outcome: 'succeeded',
            scheduled: true,
            matches: ['^'],
            steps: null,
            holdUntil: null,
          },
        ],
      },
    ])
  ),
});

function answer(url: URL): unknown {
  if (url.origin === 'https://api.cloudflare.com') {
    if (cloudflare === 'down') return null;
    if (url.pathname.endsWith('/workers/scripts'))
      return {
        success: true,
        result: [worker, 'tuturuuu-upskii'].map((id) => ({ id })),
      };
    if (url.pathname.endsWith('/deployments'))
      return {
        success: true,
        result: {
          deployments: [
            {
              id: `deployment-${served[0]}`,
              created_on: servedAt,
              versions: [{ version_id: `v-${served[0]}`, percentage: 100 }],
            },
          ],
        },
      };
    return {
      success: true,
      result: [
        {
          id: `v-${served[0]}`,
          metadata: { created_on: servedAt },
          annotations: { 'workers/message': served },
        },
      ],
    };
  }
  if (url.origin === COORDINATOR) {
    if (url.pathname === '/v1/projects' && !catalog) return null;
    if (url.pathname === '/v1/projects')
      return {
        projects: [
          {
            id: 'teach',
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
  if (url.pathname.endsWith('/release-schedules.json')) return statusFile();
  // The deployment feed's own reads.
  if (url.pathname.endsWith('/runs')) return { workflow_runs: [] };
  return { version: '1.0.0', latest: '1.0.0' };
}

/** Waits in real time; vi.waitFor would move the test clock. */
async function settled(done: () => boolean) {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 10));
  while (!done()) await pause();
  await pause();
}

describe('release schedules reader', () => {
  beforeEach(() => {
    calls.length = 0;
    held = true;
    catalog = true;
    hold = null;
    cloudflare = 'ok';
    served = 'a'.repeat(40);
    vi.useFakeTimers({ toFake: ['Date'], now: START });
    servedAt = new Date(START - 3_600_000).toISOString();
    writtenAt = new Date(START).toISOString();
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
        const body = answer(url);
        if (hold && url.pathname.includes(hold.path)) await hold.until;
        return body === null
          ? new Response('{}', { status: 500 })
          : Response.json(body);
      })
    );
  });
  afterEach(() => {
    vi.useRealTimers();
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

  it('keeps the age of a provider value it could not read again', async () => {
    vi.stubEnv('DEPLOYMENTS_CLOUDFLARE_ACCOUNT_ID', '0'.repeat(32));
    vi.stubEnv('DEPLOYMENTS_CLOUDFLARE_READ_TOKEN', 'cloudflare-token');
    held = false;
    const teach = async (actor: string) =>
      (await getReleaseSchedules(actor)).rows.find(
        (row) => row.id === 'web-teach'
      );
    const old = { sha: 'a'.repeat(40), checkedAt: START };
    expect(await teach('viewer-1')).toMatchObject({
      status: 'on_schedule',
      live: old,
    });

    // Another version goes live while the provider cannot be read.
    served = 'b'.repeat(40);
    servedAt = new Date(START + 60_000).toISOString();
    cloudflare = 'down';
    vi.setSystemTime(START + 360_000);
    const unread = {
      status: 'unknown',
      nextAt: null,
      stale: true,
      live: old,
    };
    expect(await teach('viewer-1')).toMatchObject(unread);
    // The second viewer comes while the reader waits before trying again.
    const before = calls.length;
    vi.setSystemTime(START + 370_000);
    expect(await teach('viewer-2')).toMatchObject(unread);
    expect(
      calls.slice(before).some(({ url }) => url.host === 'api.cloudflare.com')
    ).toBe(false);

    cloudflare = 'ok';
    vi.setSystemTime(START + 420_000);
    expect(await teach('viewer-2')).toMatchObject({
      status: 'on_schedule',
      live: { sha: 'b'.repeat(40), checkedAt: START + 420_000 },
    });
  });

  it('keeps a slow answer apart from a newer read by another viewer', async () => {
    vi.stubEnv('DEPLOYMENTS_CLOUDFLARE_ACCOUNT_ID', '0'.repeat(32));
    vi.stubEnv('DEPLOYMENTS_CLOUDFLARE_READ_TOKEN', 'cloudflare-token');
    held = false;
    // Just deployed, so the Worker is read again after a few seconds.
    servedAt = new Date(START - 60_000).toISOString();
    let release = () => {};
    hold = {
      path: '/tuturuuu-upskii/deployments',
      until: new Promise<void>((resolve) => {
        release = resolve;
      }),
    };
    const live = (schedules: Awaited<ReturnType<typeof getReleaseSchedules>>) =>
      schedules.rows.find((row) => row.id === 'web-teach')?.live;
    const versionReads = () =>
      calls.filter(({ url }) => url.pathname.endsWith(`${worker}/versions`))
        .length;
    const slow = getReleaseSchedules('viewer-1');
    await settled(() => versionReads() === 1);

    served = 'b'.repeat(40);
    servedAt = new Date(START + 1000).toISOString();
    vi.setSystemTime(START + 6_000);
    const quick = getReleaseSchedules('viewer-2');
    await settled(() => versionReads() === 2);
    release();
    expect(live(await slow)).toMatchObject({
      sha: 'a'.repeat(40),
      checkedAt: START,
    });
    expect(live(await quick)).toMatchObject({
      sha: 'b'.repeat(40),
      checkedAt: START + 6_000,
    });
  });

  it('looks up no commit, also when the catalog is missing', async () => {
    vi.stubEnv('DEPLOYMENTS_CLOUDFLARE_ACCOUNT_ID', '0'.repeat(32));
    vi.stubEnv('DEPLOYMENTS_CLOUDFLARE_READ_TOKEN', 'cloudflare-token');
    held = false;
    catalog = false;
    const { rows } = await getReleaseSchedules('viewer-1');
    expect(calls.some(({ url }) => url.pathname.includes('/versions'))).toBe(
      true
    );
    expect(calls.some(({ url }) => url.pathname.includes('/commits'))).toBe(
      false
    );
    // Without the catalog the publish runs are not read either.
    expect(rows.find((row) => row.id === 'web-teach')?.reasons).toContain(
      'runs_unread'
    );
  });

  it('answers each viewer from their own coordinator read', async () => {
    const teach = async (actor: string) =>
      (await getReleaseSchedules(actor)).rows.find(
        (row) => row.id === 'web-teach'
      );
    expect((await teach('viewer-1'))?.reasons).toContain('app_held');
    const publicReads = () =>
      calls.filter(({ url }) =>
        url.pathname.endsWith('/release-schedules.json')
      ).length;
    const before = publicReads();
    held = false;
    expect((await teach('viewer-2'))?.reasons).not.toContain('app_held');
    expect(publicReads()).toBe(before);
  });

  it('needs no GitHub key and says how old the status file is', async () => {
    vi.stubEnv('DEPLOYMENTS_GITHUB_READ_TOKEN', '');
    vi.stubEnv('GITHUB_TOKEN', '');
    const npm = async () => {
      resetReleaseSchedules();
      const { rows, sources } = await getReleaseSchedules('viewer-1');
      return { row: rows.find(({ id }) => id === 'npm'), sources };
    };
    expect(await npm()).toMatchObject({
      row: { status: 'on_schedule', stale: false },
      sources: { github: { state: 'ok', checkedAt: START } },
    });
    expect(calls.some(({ url }) => url.host === 'api.github.com')).toBe(false);

    const old = START - 4 * 3_600_000;
    writtenAt = new Date(old).toISOString();
    expect(await npm()).toMatchObject({
      row: {
        status: 'unknown',
        nextAt: null,
        stale: true,
        checkedAt: old,
        reasons: ['starts_packages', 'github_unread'],
      },
      sources: { github: { state: 'stale', checkedAt: old } },
    });
  });

  it('sends no hold note on, and no key to another host', async () => {
    const body = JSON.stringify(await getReleaseSchedules('viewer-1'));
    expect(body).not.toContain(NOTE);
    const hosts = new Set(
      calls
        .filter(({ headers }) => headers.has('Authorization'))
        .map(({ url }) => url.origin)
    );
    expect([...hosts].sort()).toEqual(['https://api.github.com', COORDINATOR]);
  });
});
