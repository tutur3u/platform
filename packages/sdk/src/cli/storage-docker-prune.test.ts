import { describe, expect, it } from 'vitest';
import type { StorageReport } from './storage-analyze';
import { dockerOverrides } from './storage-docker-local';
import { defaultStorageThresholds } from './storage-headroom';
import { type Exec, pruneStorage, renderPrune } from './storage-prune';
import { suggestActions } from './storage-suggest';

const now = Date.parse('2026-11-29T00:00:00Z');
const olderThanDays = 7;
const until = 'until=2026-11-22T00:00:00.000Z';
const host = 'unix:///var/run/docker.sock';
const old = `sha256:${'a'.repeat(64)}`;
const recent = `sha256:${'b'.repeat(64)}`;
const used = `sha256:${'c'.repeat(64)}`;
const imagePath = 'docker:images';

const report: StorageReport = {
  version: 1,
  generatedAt: new Date(now).toISOString(),
  platform: process.platform,
  method: 'allocated-dedup',
  thresholds: defaultStorageThresholds,
  volumes: [],
  items: [],
  worktrees: [],
  nodeModules: [],
  docker: {
    usage: [
      {
        type: 'Images',
        totalCount: 3,
        active: 1,
        sizeBytes: 16_000_000_000,
        reclaimableBytes: 14_000_000_000,
      },
    ],
    supabaseVolumes: [],
  },
  tmpOlderThanDays: 3,
  warnings: [],
};

function fixture({
  pruneOutput = 'Total reclaimed space: 0B',
  recentOnly = false,
  changedSocket = false,
}: {
  pruneOutput?: string;
  recentOnly?: boolean;
  changedSocket?: boolean;
} = {}) {
  const images = [
    {
      ID: recent,
      CreatedAt: '2022-01-01',
      localCreatedAt: '2026-11-28',
      Size: '12GB',
      Containers: '0',
    },
    ...(recentOnly
      ? []
      : [
          {
            ID: old,
            CreatedAt: '2022-01-01',
            localCreatedAt: '2026-11-15',
            Size: '2GB',
            Containers: '0',
          },
          {
            ID: used,
            CreatedAt: '2022-01-01',
            localCreatedAt: '2026-11-15',
            Size: '2GB',
            Containers: '1',
          },
        ]),
  ];
  const calls: string[][] = [];
  let contextReads = 0;
  const success = (stdout: string) => ({ status: 0, stdout, stderr: '' });
  const exec: Exec = (argv, _cwd, env) => {
    const [binary, ...args] = argv;
    expect(binary).toBe('docker');
    if (args[0] === 'context') {
      contextReads += 1;
      return success(
        JSON.stringify(
          changedSocket && contextReads > 1 ? 'unix:///other.sock' : host
        )
      );
    }
    expect(args.slice(0, 2)).toEqual(['-H', host]);
    expect(env).toEqual(dockerOverrides);
    const command = args.slice(2);
    calls.push(command);
    switch (command.slice(0, 2).join(' ')) {
      case 'image ls': {
        expect(command).toEqual([
          'image',
          'ls',
          '--all',
          '--no-trunc',
          '--quiet',
          '--filter',
          until,
        ]);
        // Both images display an old OCI creation date. Docker's containerd
        // until filter excludes the image pulled/tagged on Nov 28.
        const ids = images
          .filter(
            (image) =>
              Date.parse(image.localCreatedAt) < Date.parse(until.slice(6))
          )
          .flatMap(({ ID }) => (ID === old ? [ID, ID] : [ID]));
        return success(ids.join('\n'));
      }
      case 'system df':
        expect(command).toEqual([
          'system',
          'df',
          '-v',
          '--format',
          '{{json .Images}}',
        ]);
        return success(
          JSON.stringify(
            images.map(({ localCreatedAt: _local, ...row }) => row)
          )
        );
      case 'image prune':
        expect(command).toEqual([
          'image',
          'prune',
          '--all',
          '--force',
          '--filter',
          until,
        ]);
        return success(pruneOutput);
      case 'builder prune':
        return success(pruneOutput);
      default:
        throw new Error(`Unexpected fixture command: ${argv.join(' ')}`);
    }
  };
  const dockerOptions = {
    now,
    olderThanDays,
    exec,
    env: {},
    isSocket: () => true,
  };
  const prune = (
    apply: boolean,
    overrides: Partial<Parameters<typeof pruneStorage>[0]> = {}
  ) =>
    pruneStorage({
      ...dockerOptions,
      report,
      apply,
      categories: ['docker'],
      maxRemoveBytes: 15 * 1024 ** 3,
      paths: [],
      names: [],
      holds: () => [],
      cwds: () => [],
      openFiles: () => 'none',
      prs: () => null,
      ...overrides,
    });
  return {
    calls,
    suggest: () => suggestActions(report, dockerOptions),
    prune,
  };
}

describe('Docker storage prune', () => {
  it('uses Docker age in suggest and dry run, excluding recent pulls and images in use', () => {
    const { calls, suggest, prune } = fixture();
    expect(suggest().actions).toEqual([
      expect.objectContaining({
        path: imagePath,
        reclaimableBytes: 2_000_000_000,
      }),
    ]);
    expect(prune(false).steps).toEqual([
      expect.objectContaining({
        path: imagePath,
        status: 'planned',
        bytes: 2_000_000_000,
      }),
    ]);
    expect(calls.map((args) => args.slice(0, 2))).toEqual([
      ['image', 'ls'],
      ['system', 'df'],
      ['image', 'ls'],
      ['system', 'df'],
    ]);
  });

  it('neither suggests nor prunes an old image pulled recently when Docker finds no candidates', () => {
    const { calls, suggest, prune } = fixture({ recentOnly: true });
    expect(suggest().actions).toEqual([]);
    expect(prune(false).steps).toEqual([]);
    expect(prune(true).steps).toEqual([]);
    expect(calls.map((args) => args.slice(0, 2))).toEqual([
      ['image', 'ls'],
      ['image', 'ls'],
      ['image', 'ls'],
    ]);
  });

  it('fails a planned prune that Docker says reclaimed zero bytes', () => {
    const { calls, prune } = fixture();
    const result = prune(true);
    expect(calls.at(-1)?.slice(0, 2)).toEqual(['image', 'prune']);
    expect(result.steps[0]).toMatchObject({
      path: imagePath,
      status: 'failed',
      reclaimedBytes: 0,
    });
    expect(renderPrune(result)).toMatch(
      /failed\s+0B.*\n\s+Docker reported 0 B reclaimed/u
    );
  });

  it('shows actual Docker bytes on the done line and retains the plan estimate', () => {
    const { prune } = fixture({
      pruneOutput: `Deleted Images:\ndeleted: ${old}\n\nTotal reclaimed space: 125.5MB\n`,
    });
    const result = prune(true);
    expect(result.plannedBytes).toBe(2_000_000_000);
    expect(result.steps[0]).toMatchObject({
      status: 'done',
      bytes: 2_000_000_000,
      reclaimedBytes: 125_500_000,
    });
    expect(renderPrune(result)).toMatch(/done\s+120MiB/u);
  });

  it('refuses apply when the estimate exceeds the bound or the endpoint changes', () => {
    const { calls, prune } = fixture({ changedSocket: true });
    expect(prune(true, { maxRemoveBytes: 1 }).steps[0]).toMatchObject({
      status: 'skipped',
      reason: expect.stringContaining('--max-remove'),
    });
    expect(calls.every((args) => args[1] !== 'prune')).toBe(true);

    const changed = fixture({ changedSocket: true });
    expect(changed.prune(true).steps[0]).toMatchObject({
      status: 'failed',
      reason: 'Docker endpoint changed after planning',
    });
    expect(changed.calls.every((args) => args[1] !== 'prune')).toBe(true);
  });

  it('reports measured build-cache reclaim using the same Docker output', () => {
    const { prune } = fixture({
      pruneOutput: 'Total reclaimed space: 44.5kB\n',
    });
    const result = prune(true, {
      report: {
        ...report,
        docker: {
          usage: [
            {
              type: 'Build Cache',
              totalCount: 2,
              active: 0,
              sizeBytes: 100_000,
              reclaimableBytes: 100_000,
            },
          ],
          supabaseVolumes: [],
        },
      },
    });
    expect(result.steps).toEqual([
      expect.objectContaining({
        path: 'docker:build-cache',
        status: 'done',
        reclaimedBytes: 44_500,
      }),
    ]);
  });
});
