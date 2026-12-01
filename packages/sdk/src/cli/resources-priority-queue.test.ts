import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runResourcesCommand } from './resources';
import { atomicJson, defaultResourceConfig } from './resources-config';
import {
  defaultPriorityAging,
  type ResourcePriority,
  type ResourcePriorityAgingConfig,
  ticketPriority,
} from './resources-priority';
import { queuedResourceCommand, resourceQueueStatus } from './resources-queue';
import { newOwner, occupancy, tickets } from './resources-slots';
import {
  renderResourceStatus,
  resourceStatusDetails,
} from './resources-status';

const tempDirs: string[] = [];

async function makeTempHome(
  lanes = 1,
  priorityAging?: ResourcePriorityAgingConfig
) {
  const dir = await realpath(
    await mkdtemp(join(tmpdir(), 'ttr-priority-queue-'))
  );
  tempDirs.push(dir);
  await atomicJson(join(dir, 'config.json'), {
    ...defaultResourceConfig(),
    roots: [dir],
    validationLanes: lanes,
    vitestWorkers: 2,
    buildJobs: 2,
    ...(priorityAging ? { priorityAging } : {}),
  });
  return dir;
}

async function captureRun(argv: string[], env: NodeJS.ProcessEnv = {}) {
  const previousEnv = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(env)) {
    previousEnv.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const previousExit = process.exitCode;
  process.exitCode = undefined;
  let stdout = '';
  let stderr = '';
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr += String(chunk);
    return true;
  }) as typeof process.stderr.write;
  let error: unknown;
  let exitCode: number | string | undefined;
  try {
    await runResourcesCommand(argv);
  } catch (caught) {
    error = caught;
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
    for (const [key, value] of previousEnv.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    exitCode = process.exitCode;
    process.exitCode = previousExit;
  }
  return { stdout, stderr, error, exitCode };
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

describe('priority CLI validation, shims, legacy/unknown tickets, status, and queue admission', () => {
  it('rejects invalid CLI priority flags and invalid or release-train env defaults', async () => {
    const home = await makeTempHome();
    const cases: {
      argv: string[];
      env?: NodeJS.ProcessEnv;
      expected: string;
    }[] = [
      {
        argv: ['run', '--priority', 'critical', '--', 'echo', 'hi'],
        expected:
          '--priority must be one of: release-train, urgent, normal, background.',
      },
      {
        argv: ['run', '--priority=low', '--', 'echo', 'hi'],
        expected: '--priority',
      },
      {
        argv: ['run', '--priority=', '--', 'echo', 'hi'],
        expected: 'Missing value for --priority.',
      },
      {
        argv: ['run', '--priority', '--', 'echo', 'hi'],
        expected: 'Missing value for --priority.',
      },
      {
        argv: ['run', '--', 'echo', 'hi'],
        env: { TTR_RESOURCES_PRIORITY: 'bogus' },
        expected:
          'TTR_RESOURCES_PRIORITY must be one of: urgent, normal, background',
      },
      {
        argv: ['run', '--', 'echo', 'hi'],
        env: { TTR_RESOURCES_PRIORITY: 'release-train' },
        expected: 'TTR_RESOURCES_PRIORITY cannot set release-train',
      },
    ];
    for (const entry of cases) {
      const result = await captureRun(entry.argv, {
        TTR_RESOURCES_HOME: home,
        ...entry.env,
      });
      expect(result.error).toBeInstanceOf(Error);
      expect((result.error as Error).message).toContain(entry.expected);
    }
  });

  it('ignores TTR_RESOURCES_PRIORITY on shim invocations even when invalid or release-train', async () => {
    const home = await makeTempHome();
    for (const value of ['release-train', 'bogus']) {
      const result = await captureRun(
        ['shim', process.execPath, '--', '-e', 'process.exit(0)'],
        {
          TTR_RESOURCES_HOME: home,
          TTR_RESOURCES_PRIORITY: value,
        }
      );
      expect(result.error).toBeUndefined();
      expect(result.exitCode).toBe(0);
    }
  });

  it('reads legacy and unknown-priority tickets as normal without throwing or renaming files', async () => {
    const home = await makeTempHome(1);
    const queueDir = join(home, 'queue');
    const slot0 = join(home, 'slots', '0');
    await mkdir(queueDir, { recursive: true });
    await mkdir(slot0, { recursive: true });
    const now = Date.parse('2026-12-01T12:00:00.000Z');

    // Slot owner carrying a future unknown priority string must not close admission.
    await writeFile(
      join(slot0, 'owner.json'),
      `${JSON.stringify({
        scheduler: 2,
        pid: process.pid,
        token: 'future-owner',
        cwd: home,
        tool: 'vitest',
        command: 'vitest owner',
        priority: 'future-tier-v9',
        queuedAt: new Date(now - 5 * 60_000).toISOString(),
        startedAt: new Date(now - 4 * 60_000).toISOString(),
      })}\n`
    );

    const legacyName = `${now - 10 * 60_000}-legacy-token.json`;
    const unknownName = `${now - 8 * 60_000}-unknown-token.json`;
    const bgName = `${now - 45 * 60_000}-bg-aged.json`;
    const urgentName = `${now - 1 * 60_000}-urgent-token.json`;

    await writeFile(
      join(queueDir, legacyName),
      `${JSON.stringify({
        scheduler: 2,
        pid: process.pid,
        token: 'legacy-token',
        cwd: home,
        tool: 'vitest',
        command: 'vitest legacy',
        queuedAt: new Date(now - 10 * 60_000).toISOString(),
      })}\n`
    );
    await writeFile(
      join(queueDir, unknownName),
      `${JSON.stringify({
        scheduler: 2,
        pid: process.pid,
        token: 'unknown-token',
        cwd: home,
        tool: 'vitest',
        command: 'vitest unknown',
        priority: 'future-tier-v9',
        queuedAt: new Date(now - 8 * 60_000).toISOString(),
      })}\n`
    );
    await writeFile(
      join(queueDir, bgName),
      `${JSON.stringify({
        ...newOwner('vitest', 'vitest bg-aged', 'background'),
        token: 'bg-aged',
        queuedAt: new Date(now - 45 * 60_000).toISOString(),
      })}\n`
    );
    await writeFile(
      join(queueDir, urgentName),
      `${JSON.stringify({
        ...newOwner('vitest', 'vitest urgent', 'urgent'),
        token: 'urgent-token',
        queuedAt: new Date(now - 1 * 60_000).toISOString(),
      })}\n`
    );

    const occ = await occupancy(home);
    expect(occ.owners).toHaveLength(1);
    expect(ticketPriority(occ.owners[0]!)).toBe('normal');

    const rawTickets = await tickets(home);
    expect(rawTickets).toHaveLength(4);
    expect(
      ticketPriority(
        rawTickets.find((entry) => entry.owner.token === 'legacy-token')!.owner
      )
    ).toBe('normal');
    expect(
      ticketPriority(
        rawTickets.find((entry) => entry.owner.token === 'unknown-token')!.owner
      )
    ).toBe('normal');

    const status = await resourceQueueStatus(
      home,
      1,
      undefined,
      now,
      defaultPriorityAging
    );
    expect(
      status.waiting.map((entry) => ({
        token: entry.token,
        priority: entry.priority,
        effectivePriority: entry.effectivePriority,
      }))
    ).toEqual([
      {
        token: 'urgent-token',
        priority: 'urgent',
        effectivePriority: 'urgent',
      },
      { token: 'bg-aged', priority: 'background', effectivePriority: 'normal' },
      {
        token: 'legacy-token',
        priority: 'normal',
        effectivePriority: 'normal',
      },
      {
        token: 'unknown-token',
        priority: 'normal',
        effectivePriority: 'normal',
      },
    ]);

    const details = await resourceStatusDetails(
      status,
      now,
      new Map(),
      defaultPriorityAging
    );
    expect(details.ownerDetails[0]?.priority).toBe('normal');
    const text = renderResourceStatus({
      enabled: true,
      machine: { memoryGiB: 16, cpus: 8 },
      limits: { turboConcurrency: 1, vitestWorkers: 2 },
      laneCount: 1,
      maxLanes: 1,
      effectiveLanes: 1,
      occupied: 1,
      burst: { eligible: false, reason: 'Burst lanes are not configured' },
      ...details,
    });
    expect(text).toContain('[urgent]');
    expect(text).toContain('[background->normal]');
    expect(text).toContain('[normal]');
    expect((await readdir(queueDir)).sort()).toEqual(
      [bgName, legacyName, unknownName, urgentName].sort()
    );
  });

  it('exposes waiting ticket priority in ttr resources status --json and ignores aging env vars', async () => {
    const home = await makeTempHome(1);
    const queueDir = join(home, 'queue');
    await mkdir(queueDir, { recursive: true });
    const now = Date.now();
    await writeFile(
      join(queueDir, `${now - 2_000}-bg.json`),
      `${JSON.stringify({
        ...newOwner('vitest', 'vitest bg', 'background'),
        token: 'bg',
        queuedAt: new Date(now - 2_000).toISOString(),
      })}\n`
    );
    await writeFile(
      join(queueDir, `${now - 1_500}-legacy.json`),
      `${JSON.stringify({
        scheduler: 2,
        pid: process.pid,
        token: 'legacy',
        cwd: home,
        tool: 'vitest',
        command: 'vitest legacy',
        queuedAt: new Date(now - 1_500).toISOString(),
      })}\n`
    );
    await writeFile(
      join(queueDir, `${now - 1_000}-train.json`),
      `${JSON.stringify({
        ...newOwner('vitest', 'vitest train', 'release-train'),
        token: 'train',
        queuedAt: new Date(now - 1_000).toISOString(),
      })}\n`
    );

    const res = await captureRun(['status', '--json'], {
      TTR_RESOURCES_HOME: home,
      TTR_RESOURCES_AGING_BACKGROUND_MINUTES: '0.0001',
    });
    expect(res.error).toBeUndefined();
    const parsed = JSON.parse(res.stdout);
    expect(parsed.priorityAging).toEqual(defaultPriorityAging);
    expect(
      parsed.waiting.map(
        (entry: {
          token: string;
          priority: string;
          effectivePriority: string;
        }) => [entry.token, entry.priority, entry.effectivePriority]
      )
    ).toEqual([
      ['train', 'release-train', 'release-train'],
      ['legacy', 'normal', 'normal'],
      ['bg', 'background', 'background'],
    ]);
    expect(
      parsed.waitingDetails.map(
        (entry: {
          command: string;
          priority: string;
          effectivePriority: string;
        }) => [entry.command, entry.priority, entry.effectivePriority]
      )
    ).toEqual([
      ['vitest train', 'release-train', 'release-train'],
      ['vitest legacy', 'normal', 'normal'],
      ['vitest bg', 'background', 'background'],
    ]);
  });

  it('admits queued commands in priority/FIFO order and ignores conflicting per-waiter aging env vars', async () => {
    const home = await makeTempHome(1);
    const slot0 = join(home, 'slots', '0');
    await mkdir(slot0, { recursive: true });
    await atomicJson(join(slot0, 'owner.json'), {
      ...newOwner('holder', 'holder'),
      startedAt: new Date().toISOString(),
    });

    const logFile = join(home, 'order.log');
    const diskOk = async () => ({ admit: true as const, reason: null });
    const pressureOk = async () => ({ blocked: false, reason: null });
    const burstNo = async () => ({
      eligible: false,
      reason: 'Burst lanes are not configured',
    });

    const enqueue = async (
      label: string,
      priority?: ResourcePriority,
      env: NodeJS.ProcessEnv = {}
    ) => {
      const beforeCount = (await tickets(home)).length;
      const run = queuedResourceCommand(
        home,
        process.execPath,
        [
          '-e',
          `require('node:fs').appendFileSync(${JSON.stringify(logFile)}, ${JSON.stringify(`${label}\n`)})`,
        ],
        { ...process.env, ...env },
        true,
        1,
        pressureOk,
        burstNo,
        diskOk,
        undefined,
        priority
      );
      const deadline = Date.now() + 5_000;
      while ((await tickets(home)).length < beforeCount + 1) {
        if (Date.now() > deadline)
          throw new Error(`Timed out waiting for ${label} ticket to enqueue.`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { done: run };
    };

    // Conflicting ambient TTR_RESOURCES_AGING_* env values across waiters
    // must not cause head-election disagreement, deadlock, or self-promotion.
    const runs = [
      await enqueue('bg-1', 'background', {
        TTR_RESOURCES_AGING_BACKGROUND_MINUTES: '0.0001',
        TTR_RESOURCES_AGING_NORMAL_MINUTES: '0.0001',
      }),
      await enqueue('normal-env', undefined, {
        TTR_RESOURCES_PRIORITY: 'normal',
        TTR_RESOURCES_AGING_BACKGROUND_MINUTES: '120',
      }),
      await enqueue('urgent-1', 'urgent'),
      await enqueue('train-1', 'release-train'),
      await enqueue('urgent-2', undefined, {
        TTR_RESOURCES_PRIORITY: 'urgent',
      }),
    ];

    await rm(slot0, { recursive: true, force: true });
    const codes = await Promise.all(runs.map((entry) => entry.done));
    expect(codes).toEqual([0, 0, 0, 0, 0]);
    const order = (await readFile(logFile, 'utf8')).trim().split('\n');
    expect(order).toEqual([
      'train-1',
      'urgent-1',
      'urgent-2',
      'normal-env',
      'bg-1',
    ]);
  }, 30_000);

  it('dequeues an aged background ticket ahead of a younger normal ticket under shared config.priorityAging', async () => {
    // 0.004 minutes = 240ms: shared config.json promotes background -> normal.
    const home = await makeTempHome(1, {
      backgroundToNormalMinutes: 0.004,
      normalToUrgentMinutes: 60,
    });
    const slot0 = join(home, 'slots', '0');
    await mkdir(slot0, { recursive: true });
    await atomicJson(join(slot0, 'owner.json'), {
      ...newOwner('holder', 'holder'),
      startedAt: new Date().toISOString(),
    });

    const logFile = join(home, 'aged-order.log');
    const diskOk = async () => ({ admit: true as const, reason: null });
    const pressureOk = async () => ({ blocked: false, reason: null });
    const burstNo = async () => ({
      eligible: false,
      reason: 'Burst lanes are not configured',
    });

    const enqueue = async (label: string, priority: ResourcePriority) => {
      const beforeCount = (await tickets(home)).length;
      const run = queuedResourceCommand(
        home,
        process.execPath,
        [
          '-e',
          `require('node:fs').appendFileSync(${JSON.stringify(logFile)}, ${JSON.stringify(`${label}\n`)})`,
        ],
        { ...process.env },
        true,
        1,
        pressureOk,
        burstNo,
        diskOk,
        undefined,
        priority
      );
      const deadline = Date.now() + 5_000;
      while ((await tickets(home)).length < beforeCount + 1) {
        if (Date.now() > deadline)
          throw new Error(`Timed out waiting for ${label} ticket to enqueue.`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return { done: run };
    };

    const bg = await enqueue('bg-aged', 'background');
    await new Promise((resolve) => setTimeout(resolve, 15));
    const normal = await enqueue('normal-young', 'normal');
    // Wait past the 240ms shared config threshold so bg-aged promotes to normal.
    await new Promise((resolve) => setTimeout(resolve, 320));

    await rm(slot0, { recursive: true, force: true });
    const codes = await Promise.all([bg.done, normal.done]);
    expect(codes).toEqual([0, 0]);
    const order = (await readFile(logFile, 'utf8')).trim().split('\n');
    expect(order).toEqual(['bg-aged', 'normal-young']);
  }, 30_000);
});
