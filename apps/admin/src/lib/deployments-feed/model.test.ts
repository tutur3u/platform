import type {
  DeployLane,
  DeployRecord,
} from '@tuturuuu/internal-api/infrastructure';
import { describe, expect, it } from 'vitest';
import {
  cloudflareRows,
  coordinatorRows,
  firstLine,
  mergeFeedRows,
  runRow,
  runStatus,
  withCommitFacts,
} from './model';

const sha = (char: string) => char.repeat(40);
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function record(n: number, patch: Partial<DeployRecord> = {}): DeployRecord {
  return {
    id: id(n),
    project: 'calendar',
    environment: 'production',
    lane: 'default',
    kind: 'deploy',
    status: 'succeeded',
    sha: sha(String(n % 10)),
    ref: 'refs/heads/main',
    sourceDeploymentId: null,
    url: null,
    logsUrl: `https://github.com/tutur3u/platform/actions/runs/${n}`,
    actor: 'github:octo',
    runId: n,
    supersededBy: null,
    reconciled: true,
    failureReason: null,
    closedBy: null,
    epoch: 1,
    leaseDeadline: null,
    plan: null,
    artifact: null,
    createdAt: n * 1000,
    updatedAt: n * 1000,
    finishedAt: n * 1000 + 90_000,
    ...patch,
  };
}

const lane = (
  deployments: DeployRecord[],
  current: DeployRecord | null
): DeployLane => ({
  lane: 'default',
  epoch: 1,
  lockDeploymentId: null,
  held: false,
  holdReason: null,
  updatedAt: 0,
  current,
  deployments,
});

const rowsOf = (deployments: DeployRecord[], current: DeployRecord | null) =>
  coordinatorRows({
    project: 'calendar',
    environment: 'production',
    lane: lane(deployments, current),
  });

describe('coordinatorRows', () => {
  it('maps statuses, duration, branch and the current marker', () => {
    const one = record(1);
    const two = record(2, { status: 'failed', failureReason: 'smoke' });
    const three = record(3, { status: 'publishing', finishedAt: null });
    const rows = rowsOf([one, two, three], one);
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(`coordinator:${id(1)}`)).toMatchObject({
      status: 'ready',
      current: true,
      durationMs: 90_000,
      branch: 'main',
      author: { login: 'octo', avatarUrl: null },
      runUrl: 'https://github.com/tutur3u/platform/actions/runs/1',
    });
    expect(byId.get(`coordinator:${id(2)}`)).toMatchObject({
      status: 'error',
      current: false,
      failureReason: 'smoke',
    });
    expect(byId.get(`coordinator:${id(3)}`)).toMatchObject({
      status: 'building',
      durationMs: null,
    });
  });

  it('marks a deployment replaced by a rollback as rolled back and links the rollback to its source', () => {
    const one = record(1);
    const two = record(2);
    const rollback = record(3, { kind: 'rollback', sourceDeploymentId: id(1) });
    const rows = rowsOf([one, two, rollback], rollback);
    const status = Object.fromEntries(rows.map((row) => [row.id, row.status]));
    expect(status[`coordinator:${id(1)}`]).toBe('ready');
    expect(status[`coordinator:${id(2)}`]).toBe('rolled_back');
    const rolled = rows.find((row) => row.id === `coordinator:${id(3)}`);
    expect(rolled).toMatchObject({
      kind: 'rollback',
      current: true,
      redeployOf: { id: id(1), sha: one.sha },
    });
    // The rollback serves #1, so its own target is #2, the newest other one.
    expect(rolled?.rollbackTarget?.id).toBe(id(2));
  });

  it('targets the newest earlier success that serves something else', () => {
    const one = record(1, {
      artifact: { kind: 'worker-version', id: 'v-one', digest: null },
    });
    const failed = record(2, { status: 'failed' });
    const three = record(3);
    const rows = rowsOf([one, failed, three], three);
    const current = rows.find((row) => row.current);
    expect(current?.rollbackTarget).toEqual({
      id: id(1),
      sha: one.sha,
      versionId: 'v-one',
      createdAt: 1000,
    });
    expect(
      rows.find((row) => row.id === `coordinator:${id(1)}`)?.rollbackTarget
    ).toBeNull();
  });

  it('lists the current record even when it fell out of the recent window', () => {
    const old = record(1);
    const rows = rowsOf([record(5, { status: 'failed' })], old);
    expect(rows.map((row) => row.id)).toEqual([
      `coordinator:${id(1)}`,
      `coordinator:${id(5)}`,
    ]);
    expect(rows[0]?.current).toBe(true);
  });
});

describe('runRow and runStatus', () => {
  it('maps GitHub run states to feed statuses', () => {
    expect(runStatus('queued', null)).toBe('queued');
    expect(runStatus('waiting', null)).toBe('queued');
    expect(runStatus('in_progress', null)).toBe('building');
    expect(runStatus('completed', 'success')).toBe('ready');
    expect(runStatus('completed', 'failure')).toBe('error');
    expect(runStatus('completed', 'timed_out')).toBe('error');
    expect(runStatus('completed', 'cancelled')).toBe('canceled');
    expect(runStatus('completed', 'neutral')).toBe('unknown');
    expect(runStatus(null, null)).toBe('unknown');
  });

  it('measures only finished runs and keeps the first commit line', () => {
    const row = runRow({
      project: 'desktop-beta',
      environment: 'production',
      workflow: 'desktop-beta.yaml',
      id: 42,
      status: 'completed',
      conclusion: 'success',
      sha: sha('a'),
      branch: 'main',
      message: 'feat: ship\n\nbody',
      author: { login: 'octo', avatarUrl: null },
      url: 'https://github.com/x',
      createdAt: 1000,
      updatedAt: 61_000,
    });
    expect(row).toMatchObject({
      id: 'github:42',
      kind: 'run',
      status: 'ready',
      commitMessage: 'feat: ship',
      durationMs: 60_000,
      receipts: { workflow: 'desktop-beta.yaml' },
    });
    expect(
      runRow({
        ...row,
        ...{
          project: 'p',
          environment: 'production',
          workflow: 'w.yaml',
          id: 1,
          status: 'in_progress',
          conclusion: null,
          sha: null,
          branch: null,
          message: null,
          author: null,
          url: null,
          createdAt: 1,
          updatedAt: 9,
        },
      }).durationMs
    ).toBeNull();
  });
});

describe('cloudflareRows', () => {
  const deployment = (n: number, patch = {}) => ({
    script: 'tuturuuu-web-vinext-dashboard',
    id: `d${n}`,
    createdAt: n * 1000,
    trigger: 'deployment',
    message: `vinext dashboard ${sha(String(n))}`,
    author: 'ci',
    versionId: `v${n}`,
    ...patch,
  });

  it('marks the newest as current and the rest as superseded or rolled back', () => {
    const rows = cloudflareRows([
      deployment(1),
      deployment(3, { trigger: 'rollback', versionId: 'v1', message: null }),
      deployment(2),
    ]);
    expect(rows.map((row) => [row.id, row.status, row.current])).toEqual([
      ['cloudflare:tuturuuu-web-vinext-dashboard:d3', 'ready', true],
      ['cloudflare:tuturuuu-web-vinext-dashboard:d2', 'rolled_back', false],
      ['cloudflare:tuturuuu-web-vinext-dashboard:d1', 'superseded', false],
    ]);
    expect(rows[0]).toMatchObject({
      app: 'web-vinext-dashboard',
      kind: 'rollback',
      sha: null,
      rollbackTarget: { id: 'd2', versionId: 'v2', sha: sha('2') },
    });
    expect(rows[1]?.sha).toBe(sha('2'));
  });
});

describe('mergeFeedRows', () => {
  const coordinator = rowsOf([record(1)], record(1)).map((row) => ({
    ...row,
    app: 'dashboard',
    sha: sha('9'),
    createdAt: 1_000_000,
  }));
  const worker = (
    patch: Partial<Parameters<typeof cloudflareRows>[0][number]>
  ) =>
    cloudflareRows([
      {
        script: 'tuturuuu-web-vinext-dashboard',
        id: 'd1',
        createdAt: 1_000_000 + 60_000,
        trigger: 'deployment',
        message: `vinext dashboard ${sha('9')}`,
        author: 'ci',
        versionId: 'v9',
        ...patch,
      },
    ]);

  it('folds a matching Worker deployment into the coordinator row', () => {
    const rows = mergeFeedRows({
      coordinator,
      runs: [],
      cloudflare: worker({}),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: 'coordinator',
      versionId: 'v9',
      receipts: { cloudflareScript: 'tuturuuu-web-vinext-dashboard' },
    });
  });

  it('keeps a Worker deployment for another app or far in time', () => {
    expect(
      mergeFeedRows({
        coordinator,
        runs: [],
        cloudflare: worker({ script: 'tuturuuu-calendar' }),
      })
    ).toHaveLength(2);
    expect(
      mergeFeedRows({
        coordinator,
        runs: [],
        cloudflare: worker({ createdAt: 1_000_000 + 3_600_000 }),
      })
    ).toHaveLength(2);
    // `dash` is not a whole name part of the script.
    expect(
      mergeFeedRows({
        coordinator: coordinator.map((row) => ({ ...row, app: 'dash' })),
        runs: [],
        cloudflare: worker({}),
      })
    ).toHaveLength(2);
  });

  it('never lends a sibling Worker readback to another project', () => {
    for (const [script, app] of [
      ['tuturuuu-meet-realtime', 'meet'],
      ['tuturuuu-web-vinext-dashboard', 'web'],
      ['tuturuuu-web-public-docs', 'web'],
      ['tuturuuu-mail-email-routing', 'mail'],
    ] as const)
      expect(
        mergeFeedRows({
          coordinator: coordinator.map((row) => ({ ...row, app })),
          runs: [],
          cloudflare: worker({ script }),
        }),
        `${script} vs ${app}`
      ).toHaveLength(2);
    expect(
      mergeFeedRows({
        coordinator: coordinator.map((row) => ({ ...row, app: 'calendar' })),
        runs: [],
        cloudflare: worker({ script: 'tuturuuu-calendar' }),
      })
    ).toHaveLength(1);
  });

  it('never marks a record live from another version of the same commit', () => {
    const rows = mergeFeedRows({
      coordinator: coordinator.map((row) => ({
        ...row,
        versionId: 'v-coord',
        current: false,
        confirmedLiveAt: null,
      })),
      runs: [],
      cloudflare: worker({ versionId: 'v-other', versionPercent: 100 }),
    });
    expect(rows).toHaveLength(2);
    const record = rows.find((row) => row.source === 'coordinator');
    expect(record).toMatchObject({
      versionId: 'v-coord',
      confirmedLiveAt: null,
    });
    expect(rows.find((row) => row.source === 'cloudflare')).toMatchObject({
      versionId: 'v-other',
    });
  });

  it('matches by artifact version regardless of time and name', () => {
    const rows = mergeFeedRows({
      coordinator: coordinator.map((row) => ({ ...row, versionId: 'v9' })),
      runs: [],
      cloudflare: worker({ script: 'tuturuuu-other', createdAt: 0 }),
    });
    expect(rows).toHaveLength(1);
  });

  it('drops runs the coordinator already recorded and sorts newest first', () => {
    const recorded = runRow({
      project: 'calendar',
      environment: 'production',
      workflow: 'calendar.yaml',
      id: 1,
      status: 'completed',
      conclusion: 'success',
      sha: null,
      branch: null,
      message: null,
      author: null,
      url: null,
      createdAt: 5,
      updatedAt: 6,
    });
    const orphan = {
      ...recorded,
      id: 'github:77',
      runId: 77,
      createdAt: 2_000_000,
    };
    const rows = mergeFeedRows({
      coordinator,
      runs: [recorded, orphan],
      cloudflare: [],
    });
    expect(rows.map((row) => row.id)).toEqual([
      'github:77',
      coordinator[0]?.id,
    ]);
  });

  it('retains every deployment for paging unless explicitly limited', () => {
    const many = Array.from({ length: 405 }, (_, n) => ({
      ...coordinator[0]!,
      id: `coordinator:${n}`,
      createdAt: n,
    }));
    expect(
      mergeFeedRows({ coordinator: many, runs: [], cloudflare: [] })
    ).toHaveLength(405);
    expect(
      mergeFeedRows({ coordinator: many, runs: [], cloudflare: [], limit: 3 })
    ).toHaveLength(3);
  });
});

describe('commit facts', () => {
  it('fills missing messages and prefers GitHub authors', () => {
    const [row] = rowsOf([record(1)], null);
    const [filled] = withCommitFacts(
      [row!],
      new Map([
        [
          row!.sha!,
          {
            message: 'fix: x',
            author: {
              login: 'gh',
              avatarUrl: 'https://avatars.githubusercontent.com/u/1',
            },
          },
        ],
      ])
    );
    expect(filled).toMatchObject({
      commitMessage: 'fix: x',
      author: { login: 'gh' },
    });
  });

  it('truncates long first lines', () => {
    expect(firstLine('a'.repeat(300))).toHaveLength(200);
    expect(firstLine('  \nsecond')).toBeNull();
  });
});
