import type {
  DeployProject,
  DeployRecord,
} from '@tuturuuu/internal-api/infrastructure';
import { describe, expect, it, vi } from 'vitest';
import {
  buildDeploymentFeed,
  type FeedDependencies,
  MAX_COMMIT_LOOKUPS,
  MAX_RUN_WORKFLOWS,
  mapLimit,
  runWorkflows,
} from './feed';

const project = (
  id: string,
  production: string[],
  staging: string[] = [],
  repository?: string
): DeployProject => ({
  id,
  provider: 'cloudflare',
  workflows: { production, staging, preview: ['preview.yaml'] },
  ...(repository ? { repository } : {}),
});

const record = (n: number, project: string): DeployRecord => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  project,
  environment: 'production',
  lane: 'default',
  kind: 'deploy',
  status: 'succeeded',
  sha: n.toString(16).padStart(40, '0'),
  ref: 'refs/heads/main',
  sourceDeploymentId: null,
  url: null,
  logsUrl: null,
  actor: null,
  runId: n,
  supersededBy: null,
  reconciled: true,
  failureReason: null,
  closedBy: null,
  epoch: 1,
  leaseDeadline: null,
  plan: null,
  artifact: null,
  createdAt: n,
  updatedAt: n,
  finishedAt: n + 1,
});

function deps(patch: Partial<FeedDependencies> = {}): FeedDependencies {
  return {
    coordinator: null,
    github: {
      commit: vi.fn(async () => ({ message: 'msg', author: null })),
      workflowRuns: vi.fn(async () => []),
    },
    cloudflare: null,
    commitCache: new Map(),
    now: () => Date.parse('2026-12-16T00:00:00Z'),
    ...patch,
  };
}

describe('runWorkflows', () => {
  it('keeps workflows bound to exactly one first-party project environment', () => {
    const workflows = runWorkflows([
      project('calendar', [
        'wave1-native-production.yaml → wave1-native-publish.yaml',
        'calendar-cloudflare.yaml → wave1-native-publish.yaml',
      ]),
      project('mail', [
        'wave1-native-production.yaml → wave1-native-publish.yaml',
      ]),
      project('desktop-beta', ['desktop-beta.yaml']),
      project('upskii', ['cloudflare-deploy.yml'], [], 'upskii/platform'),
    ]);
    expect(workflows).toEqual([
      {
        workflow: 'calendar-cloudflare.yaml',
        project: 'calendar',
        environment: 'production',
      },
      {
        workflow: 'desktop-beta.yaml',
        project: 'desktop-beta',
        environment: 'production',
      },
    ]);
  });

  it('caps the workflows read per snapshot', () => {
    const many = Array.from({ length: 40 }, (_, n) =>
      project(`app-${n}`, [`app-${String(n).padStart(2, '0')}.yaml`])
    );
    expect(runWorkflows(many)).toHaveLength(MAX_RUN_WORKFLOWS);
  });
});

describe('buildDeploymentFeed', () => {
  it('reports unconfigured sources and reads nothing it cannot', async () => {
    const d = deps();
    const feed = await buildDeploymentFeed(d);
    expect(feed.sources).toEqual({
      coordinator: 'unconfigured',
      github: 'ok',
      cloudflare: 'unconfigured',
    });
    expect(feed.rows).toEqual([]);
    expect(d.github?.workflowRuns).not.toHaveBeenCalled();
  });

  it('reads production and staging only for environments with publishers', async () => {
    const environment = vi.fn(async (name: string, env: string) => ({
      ok: true as const,
      state: {
        stopped: false,
        stopRevision: 0,
        stopReason: null,
        stoppedBy: null,
        lanes: [
          {
            lane: 'default',
            epoch: 1,
            lockDeploymentId: null,
            held: false,
            holdReason: null,
            updatedAt: 0,
            current: null,
            deployments: [record(env === 'production' ? 1 : 2, name)],
          },
        ],
      },
    }));
    const d = deps({
      coordinator: {
        projects: async () => [
          project('calendar', ['c.yaml'], ['s.yaml']),
          project('mail', ['m.yaml']),
        ],
        environment,
      },
    });
    const feed = await buildDeploymentFeed(d);
    expect(environment.mock.calls.map((call) => call.join(':')).sort()).toEqual(
      ['calendar:production', 'calendar:staging', 'mail:production']
    );
    expect(feed.sources.coordinator).toBe('ok');
    expect(feed.rows.every((row) => row.commitMessage === 'msg')).toBe(true);
  });

  it('marks a source partial when some reads fail, unavailable when all do', async () => {
    const coordinator = {
      projects: async () => [
        project('a', ['a.yaml']),
        project('b', ['b.yaml']),
      ],
      environment: vi.fn(async (name: string) =>
        name === 'a'
          ? { ok: false as const, error: 'COORDINATOR_UNREACHABLE' }
          : {
              ok: true as const,
              state: {
                stopped: false,
                stopRevision: 0,
                stopReason: null,
                stoppedBy: null,
                lanes: [],
              },
            }
      ),
    };
    const failingRuns = vi.fn(async () => null);
    const feed = await buildDeploymentFeed(
      deps({
        coordinator,
        github: { commit: vi.fn(async () => null), workflowRuns: failingRuns },
        cloudflare: {
          scripts: async () => null,
          deployments: async () => null,
        },
      })
    );
    expect(feed.sources).toEqual({
      coordinator: 'partial',
      github: 'unavailable',
      cloudflare: 'unavailable',
    });
    const down = await buildDeploymentFeed(
      deps({
        coordinator: {
          projects: async () => {
            throw new Error('down');
          },
          environment: vi.fn(),
        },
      })
    );
    expect(down.sources.coordinator).toBe('unavailable');
  });

  it('reports GitHub and Cloudflare health per read, from fixtures', async () => {
    const coordinator = {
      projects: async () => [
        project('a', ['a.yaml']),
        project('b', ['b.yaml']),
      ],
      environment: vi.fn(async () => ({
        ok: true as const,
        state: {
          stopped: false,
          stopRevision: 0,
          stopReason: null,
          stoppedBy: null,
          lanes: [],
        },
      })),
    };
    const deployment = (script: string) => ({
      script,
      id: `${script}-d1`,
      createdAt: 1000,
      trigger: 'deployment',
      message: `release ${'a'.repeat(40)}`,
      author: 'ci',
      versionId: `${script}-v1`,
    });
    const build = (failing: ReadonlySet<string>) =>
      buildDeploymentFeed(
        deps({
          coordinator,
          github: {
            commit: vi.fn(async () => ({ message: 'msg', author: null })),
            workflowRuns: vi.fn(async (workflow: string) =>
              failing.has(workflow) ? null : []
            ),
          },
          cloudflare: {
            scripts: async () => ['tuturuuu-a', 'tuturuuu-b'],
            deployments: async (script: string) =>
              failing.has(script) ? null : [deployment(script)],
          },
        })
      );

    const healthy = await build(new Set());
    expect(healthy.sources).toEqual({
      coordinator: 'ok',
      github: 'ok',
      cloudflare: 'ok',
    });
    expect(
      healthy.rows
        .filter((row) => row.source === 'cloudflare')
        .map((row) => [row.versionId, row.current])
        .sort()
    ).toEqual([
      ['tuturuuu-a-v1', true],
      ['tuturuuu-b-v1', true],
    ]);

    const degraded = await build(new Set(['a.yaml', 'tuturuuu-b']));
    expect(degraded.sources).toEqual({
      coordinator: 'ok',
      github: 'partial',
      cloudflare: 'partial',
    });
    expect(
      degraded.rows
        .filter((row) => row.source === 'cloudflare')
        .map((row) => row.versionId)
    ).toEqual(['tuturuuu-a-v1']);
  });

  it('bounds uncached commit lookups, skips external repositories and reuses the cache', async () => {
    const records = Array.from({ length: 50 }, (_, n) => record(n + 1, 'web'));
    const lanes = (rows: DeployRecord[]) => ({
      ok: true as const,
      state: {
        stopped: false,
        stopRevision: 0,
        stopReason: null,
        stoppedBy: null,
        lanes: [
          {
            lane: 'default',
            epoch: 1,
            lockDeploymentId: null,
            held: false,
            holdReason: null,
            updatedAt: 0,
            current: null,
            deployments: rows,
          },
        ],
      },
    });
    const commit = vi.fn(async () => ({ message: 'm', author: null }));
    const d = deps({
      coordinator: {
        projects: async () => [
          project('web', ['w.yaml']),
          project('upskii', ['u.yml'], [], 'upskii/platform'),
        ],
        environment: async (name) =>
          lanes(name === 'web' ? records : [record(999, 'upskii')]),
      },
      github: { commit, workflowRuns: vi.fn(async () => []) },
    });
    await buildDeploymentFeed(d);
    expect(commit).toHaveBeenCalledTimes(MAX_COMMIT_LOOKUPS);
    expect(commit).not.toHaveBeenCalledWith(record(999, 'upskii').sha);
    commit.mockClear();
    await buildDeploymentFeed(d);
    expect(commit).toHaveBeenCalledTimes(50 - MAX_COMMIT_LOOKUPS);

    // A retained history larger than the cache must still stop making reads.
    records.push(
      ...Array.from({ length: 1100 }, (_, i) => record(i + 51, 'web'))
    );
    d.commitCache.clear();
    commit.mockClear();
    for (let i = 0; i < 15; i++) await buildDeploymentFeed(d);
    expect(commit).toHaveBeenCalledTimes(400);
    expect(commit).toHaveBeenCalledWith(record(1150, 'web').sha);
    expect(commit).not.toHaveBeenCalledWith(record(1, 'web').sha);
    commit.mockClear();
    const warm = await buildDeploymentFeed(d);
    expect(warm.rows.length).toBeGreaterThan(1000);
    expect(warm.commitsPending).toBe(0);
    expect(commit).not.toHaveBeenCalled();
  });
});

describe('mapLimit', () => {
  it('never runs more than the limit at once and keeps order', async () => {
    let running = 0;
    let peak = 0;
    const result = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, n));
      running--;
      return n * 2;
    });
    expect(result).toEqual([10, 2, 8, 4, 6]);
    expect(peak).toBe(2);
  });
});
