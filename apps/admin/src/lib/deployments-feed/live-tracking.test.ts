import type { DeployRecord } from '@tuturuuu/internal-api/infrastructure';
import { describe, expect, it, vi } from 'vitest';
import { parseDeployWait } from '../infrastructure/deploy-coordinator';
import {
  COLD_TTL_MS,
  createCloudflareCache,
  HOT_TTL_MS,
  HOT_WINDOW_MS,
} from './cloudflare-cache';
import {
  cloudflareRows,
  coordinatorRows,
  countUnrecorded,
  mergeFeedRows,
  UNRECORDED_WINDOW_MS,
} from './model';

const sha = (char: string) => char.repeat(40);
const SCRIPT = 'tuturuuu-mastermind';

function record(patch: Partial<DeployRecord> = {}): DeployRecord {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    project: 'mastermind',
    environment: 'production',
    lane: 'default',
    kind: 'deploy',
    status: 'succeeded',
    sha: sha('a'),
    ref: 'refs/heads/main',
    sourceDeploymentId: null,
    url: null,
    logsUrl: null,
    actor: 'github:octo',
    runId: 7,
    supersededBy: null,
    reconciled: false,
    failureReason: null,
    closedBy: null,
    epoch: 1,
    leaseDeadline: null,
    plan: null,
    artifact: { kind: 'worker-version', id: 'v-a', digest: null },
    createdAt: 1_000_000,
    updatedAt: 1_000_000,
    finishedAt: 1_090_000,
    ...patch,
  };
}

const coordinator = (deployment: DeployRecord) =>
  coordinatorRows({
    project: 'mastermind',
    environment: 'production',
    lane: {
      lane: 'default',
      epoch: 1,
      lockDeploymentId: null,
      held: false,
      holdReason: null,
      updatedAt: 0,
      current: deployment,
      deployments: [deployment],
    },
  });

describe('Cloudflare rows from deployments and versions', () => {
  const deployment = {
    script: SCRIPT,
    id: 'd1',
    createdAt: 2_000_000,
    trigger: 'deployment',
    message: null,
    author: null,
    versionId: 'v-a',
    versionPercent: 100,
  };
  const version = {
    script: SCRIPT,
    id: 'v-a',
    createdAt: 1_900_000,
    sha: sha('a'),
    trigger: 'version_upload',
    author: 'person',
  };

  it('takes the SHA from the version and confirms live only at 100%', () => {
    const [row] = cloudflareRows([deployment], [version]);
    expect(row).toMatchObject({
      sha: sha('a'),
      triggeredAt: 1_900_000,
      finishedAt: 2_000_000,
      durationMs: 100_000,
      confirmedLiveAt: 2_000_000,
      author: { login: 'person', avatarUrl: null },
    });
    const [split] = cloudflareRows(
      [{ ...deployment, versionPercent: 90 }],
      [version]
    );
    expect(split?.confirmedLiveAt).toBeNull();
  });

  it('lists a version uploaded after the serving deployment as staged', () => {
    const rows = cloudflareRows(
      [deployment],
      [version, { ...version, id: 'v-b', createdAt: 2_100_000, sha: sha('b') }]
    );
    expect(rows.map((row) => [row.kind, row.status, row.sha])).toEqual([
      ['deploy', 'ready', sha('a')],
      ['upload', 'staged', sha('b')],
    ]);
  });

  it('folds the provider readback into the coordinator record', () => {
    const merged = mergeFeedRows({
      coordinator: coordinator(record()),
      runs: [],
      cloudflare: cloudflareRows([deployment], [version]),
    });
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      source: 'coordinator',
      status: 'ready',
      confirmedLiveAt: 2_000_000,
      versionId: 'v-a',
    });
    expect(countUnrecorded(merged, 2_000_000)).toBe(0);
  });

  it('never lets a staging Worker confirm a production record', () => {
    const staging = cloudflareRows(
      [{ ...deployment, script: `${SCRIPT}-staging`, versionId: 'v-s' }],
      [{ ...version, script: `${SCRIPT}-staging`, id: 'v-s' }]
    );
    expect(staging[0]?.environment).toBe('staging');
    const merged = mergeFeedRows({
      coordinator: coordinator(record({ artifact: null })),
      runs: [],
      cloudflare: staging,
    });
    expect(merged).toHaveLength(2);
    expect(
      merged.find((row) => row.source === 'coordinator')?.confirmedLiveAt
    ).toBeNull();
    expect(countUnrecorded(merged, 2_000_000)).toBe(0);
  });

  it('gives the readback to the retry that published, not a failed attempt', () => {
    const failed = record({
      id: '00000000-0000-4000-8000-00000000000f',
      status: 'failed',
      artifact: null,
      createdAt: 1_900_000,
    });
    const retry = record({ artifact: null, createdAt: 1_950_000 });
    const rows = coordinatorRows({
      project: 'mastermind',
      environment: 'production',
      lane: {
        lane: 'default',
        epoch: 1,
        lockDeploymentId: null,
        held: false,
        holdReason: null,
        updatedAt: 0,
        current: retry,
        deployments: [failed, retry],
      },
    });
    const merged = mergeFeedRows({
      coordinator: rows,
      runs: [],
      cloudflare: cloudflareRows([deployment], [version]),
    });
    expect(merged).toHaveLength(2);
    expect(merged.find((row) => row.status === 'error')?.versionId).toBeNull();
    expect(merged.find((row) => row.status === 'ready')).toMatchObject({
      versionId: 'v-a',
      confirmedLiveAt: 2_000_000,
    });
  });

  it('never calls a record live once another version serves', () => {
    // An out-of-band deploy of v-b replaced the coordinator's v-a.
    const manual = {
      ...deployment,
      id: 'd2',
      createdAt: 3_000_000,
      versionId: 'v-b',
    };
    const merged = mergeFeedRows({
      coordinator: coordinator(record()),
      runs: [],
      cloudflare: cloudflareRows(
        [manual, deployment],
        [version, { ...version, id: 'v-b', sha: sha('b') }]
      ),
    });
    const record_ = merged.find((row) => row.source === 'coordinator');
    expect(record_).toMatchObject({ current: false, confirmedLiveAt: null });
    expect(merged.find((row) => row.id.endsWith('d2'))).toMatchObject({
      current: true,
      confirmedLiveAt: 3_000_000,
    });
  });

  it('counts provider deployments no record covers as unrecorded', () => {
    const merged = mergeFeedRows({
      coordinator: [],
      runs: [],
      cloudflare: cloudflareRows(
        [deployment, { ...deployment, id: 'd0', createdAt: 1_000 }],
        [version]
      ),
    });
    expect(countUnrecorded(merged, 2_000_000)).toBe(2);
    expect(countUnrecorded(merged, 2_000_000 + UNRECORDED_WINDOW_MS)).toBe(1);
  });
});

describe('coordinator wait records', () => {
  it('parses a declared wait and drops malformed parts', () => {
    expect(
      parseDeployWait({
        kind: 'migration',
        reason: 'Waiting for migration 20261217 to be live.',
        since: 1_797_447_000_000,
        blockedBy: [
          { app: 'database', environment: 'production', sha: sha('c') },
          { app: 'x', environment: 'moon' },
          { app: 'web', environment: 'production', sha: 'short' },
        ],
      })
    ).toEqual({
      kind: 'migration',
      reason: 'Waiting for migration 20261217 to be live.',
      since: 1_797_447_000_000,
      blockedBy: [
        { app: 'database', environment: 'production', sha: sha('c') },
        { app: 'web', environment: 'production' },
      ],
    });
    expect(parseDeployWait({ kind: 'held', reason: 'a\nb', since: 1 })).toBe(
      null
    );
    expect(parseDeployWait(undefined)).toBeNull();
    // Unknown kinds and non-finite times are rejected, not cast through.
    expect(
      parseDeployWait({ kind: 'anything', reason: 'r', since: 1 })
    ).toBeNull();
    expect(
      parseDeployWait({ kind: 'held', reason: 'r', since: Infinity })
    ).toBeNull();
    expect(
      parseDeployWait({ kind: 'staged', reason: 'held at stage', since: 1 })
    ).toMatchObject({ kind: 'staged' });
  });

  it('carries the wait onto the feed row', () => {
    const [row] = coordinator(
      record({
        status: 'queued',
        wait: {
          kind: 'lane-busy',
          reason: 'Another deploy holds the lane.',
          blockedBy: [],
          since: 5,
        },
      })
    );
    expect(row?.wait).toEqual({
      kind: 'lane-busy',
      reason: 'Another deploy holds the lane.',
      blockedBy: [],
      since: 5,
    });
  });
});

describe('shared Cloudflare cache', () => {
  const source = (createdAt: number) => ({
    scripts: vi.fn(async () => [SCRIPT]),
    deployments: vi.fn(async () => [
      {
        script: SCRIPT,
        id: 'd1',
        createdAt,
        trigger: 'deployment',
        message: null,
        author: null,
        versionId: 'v-a',
        versionPercent: 100,
      },
    ]),
    versions: vi.fn(async () => [
      {
        script: SCRIPT,
        id: 'v-a',
        createdAt,
        sha: null,
        trigger: null,
        author: null,
      },
    ]),
    errors: () => [],
  });

  it('re-reads a recently deployed Worker every few seconds', async () => {
    let now = 10 * HOT_WINDOW_MS;
    const cache = createCloudflareCache(() => now);
    const upstream = source(now - 1000);
    const reader = cache.wrap(upstream);
    await reader.deployments(SCRIPT);
    await reader.deployments(SCRIPT);
    expect(upstream.deployments).toHaveBeenCalledTimes(1);
    now += HOT_TTL_MS;
    await reader.deployments(SCRIPT);
    expect(upstream.deployments).toHaveBeenCalledTimes(2);
  });

  it('re-reads a quiet Worker only after the cold interval unless in flight', async () => {
    let now = 10 * HOT_WINDOW_MS;
    const cache = createCloudflareCache(() => now);
    const upstream = source(now - 2 * HOT_WINDOW_MS);
    let inflight = false;
    const reader = cache.wrap(upstream, () => inflight);
    await reader.deployments(SCRIPT);
    now += HOT_TTL_MS;
    await reader.deployments(SCRIPT);
    expect(upstream.deployments).toHaveBeenCalledTimes(1);
    inflight = true;
    await reader.deployments(SCRIPT);
    expect(upstream.deployments).toHaveBeenCalledTimes(2);
    inflight = false;
    now += COLD_TTL_MS;
    await reader.deployments(SCRIPT);
    expect(upstream.deployments).toHaveBeenCalledTimes(3);
  });

  it('reads versions again only when a deployment names an unseen one', async () => {
    let now = 10 * HOT_WINDOW_MS;
    const cache = createCloudflareCache(() => now);
    const upstream = source(now - 2 * HOT_WINDOW_MS);
    const reader = cache.wrap(upstream);
    await reader.deployments(SCRIPT);
    await reader.versions(SCRIPT);
    now += HOT_TTL_MS;
    await reader.versions(SCRIPT);
    expect(upstream.versions).toHaveBeenCalledTimes(1);
  });
});
