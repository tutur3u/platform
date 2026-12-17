// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  coordinatorCalls: [] as Array<{ actor: string; url: string }>,
  coordinatorDelay: null as (() => Promise<void>) | null,
  workflows: [] as string[],
  githubCalls: [] as string[],
  githubStatus: 200,
}));

vi.mock('server-only', () => ({}));

import { getDeploymentFeed, resetDeploymentFeedCache } from './feed.server';

function makeProjectResponse(actor: string) {
  return Response.json({
    projects: [
      {
        id: `project-for-${actor}`,
        provider: 'cloudflare',
        workflows: { production: mocks.workflows, staging: [], preview: [] },
      },
    ],
  });
}

describe('getDeploymentFeed per-actor snapshot cache', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T10:00:00Z'));
    mocks.coordinatorCalls = [];
    mocks.coordinatorDelay = null;
    mocks.workflows = [];
    mocks.githubCalls = [];
    mocks.githubStatus = 200;
    resetDeploymentFeedCache();
    process.env.DEPLOY_COORDINATOR_ORIGIN = 'https://deploy.example.test';
    process.env.DEPLOY_COORDINATOR_OPERATOR_TOKEN = 'test-operator-token';
    delete process.env.DEPLOYMENTS_CLOUDFLARE_ACCOUNT_ID;
    delete process.env.DEPLOYMENTS_CLOUDFLARE_READ_TOKEN;
    delete process.env.DEPLOYMENTS_GITHUB_READ_TOKEN;
    delete process.env.GITHUB_TOKEN;

    globalThis.fetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith('https://deploy.example.test/')) {
          const headers = new Headers(init?.headers);
          const actor = headers.get('X-Deploy-Actor') ?? '';
          mocks.coordinatorCalls.push({ actor, url });
          if (mocks.coordinatorDelay) {
            await mocks.coordinatorDelay();
          }
          return makeProjectResponse(actor);
        }
        mocks.githubCalls.push(url);
        return mocks.githubStatus === 200
          ? Response.json({ workflow_runs: [] })
          : new Response('{}', { status: mocks.githubStatus });
      }
    ) as typeof globalThis.fetch;
  });

  afterEach(() => {
    resetDeploymentFeedCache();
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('does not share an actor-scoped coordinator read between two different admins within 60 seconds', async () => {
    await getDeploymentFeed('admin-1');
    vi.advanceTimersByTime(10_000);
    await getDeploymentFeed('admin-2');

    expect(mocks.coordinatorCalls.map((call) => call.actor)).toEqual([
      'admin-1',
      'admin-2',
    ]);
  });

  it('does not coalesce concurrent in-flight reads across different admin actors', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    mocks.coordinatorDelay = async () => {
      calls += 1;
      if (calls === 1) await firstGate;
    };

    const first = getDeploymentFeed('admin-1');
    const second = getDeploymentFeed('admin-2');
    await Promise.resolve();
    releaseFirst();

    await Promise.all([first, second]);

    expect(mocks.coordinatorCalls.map((call) => call.actor).sort()).toEqual([
      'admin-1',
      'admin-2',
    ]);
  });

  it('reuses the cached snapshot and coalesces concurrent reads for the same admin within 4 seconds', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mocks.coordinatorDelay = async () => gate;

    const a = getDeploymentFeed('admin-1');
    const b = getDeploymentFeed('admin-1');
    await Promise.resolve();
    release();

    const [feedA, feedB] = await Promise.all([a, b]);
    expect(feedA).toEqual(feedB);
    expect(mocks.coordinatorCalls.map((call) => call.actor)).toEqual([
      'admin-1',
    ]);

    mocks.coordinatorDelay = null;
    vi.advanceTimersByTime(3_000);
    await getDeploymentFeed('admin-1');
    expect(mocks.coordinatorCalls.map((call) => call.actor)).toEqual([
      'admin-1',
    ]);

    vi.advanceTimersByTime(2_000);
    await getDeploymentFeed('admin-1');
    expect(mocks.coordinatorCalls.map((call) => call.actor)).toEqual([
      'admin-1',
      'admin-1',
    ]);
  });

  it('bounds the per-actor cache and evicts the least recently used actor', async () => {
    for (let index = 0; index < 33; index += 1) {
      await getDeploymentFeed(`admin-${index}`);
    }
    mocks.coordinatorCalls = [];

    // admin-0 was evicted once 33 distinct actors filled the 32-entry cache.
    await getDeploymentFeed('admin-0');
    expect(mocks.coordinatorCalls.map((call) => call.actor)).toEqual([
      'admin-0',
    ]);
  });

  it('shares publish runs across viewers and backs off after a GitHub failure', async () => {
    process.env.GITHUB_TOKEN = 'test-github-token';
    mocks.workflows = ['web-deploy.yaml'];
    const runs = () =>
      mocks.githubCalls.filter((url) => url.includes('/runs?')).length;
    await getDeploymentFeed('admin-1');
    await getDeploymentFeed('admin-2');
    expect(runs()).toBe(1);

    mocks.githubStatus = 403;
    vi.advanceTimersByTime(61_000);
    await getDeploymentFeed('admin-1');
    expect(runs()).toBe(2);
    vi.advanceTimersByTime(30_000);
    await getDeploymentFeed('admin-1');
    expect(runs()).toBe(2);
    vi.advanceTimersByTime(31_000);
    await getDeploymentFeed('admin-1');
    expect(runs()).toBe(3);
  });

  it('rejects a blank actor instead of writing an unkeyed snapshot', async () => {
    await expect(getDeploymentFeed('   ')).rejects.toMatchObject({
      message: 'Deployment feed requires a non-empty actor',
    });
    expect(mocks.coordinatorCalls).toEqual([]);
  });
});
