import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runResourcesCommand } from './resources';
import * as gate from './resources-disk-gate';
import * as override from './resources-disk-override';
import {
  atomicJson,
  defaultResourceConfig,
  normalizeResourceConfig,
  type ResourceConfig,
  readResourceConfig,
} from './resources-config';
import {
  bandedDiskAdmission,
  bypassDiskBlocked,
} from './resources-disk-admission';
import {
  defaultDiskBands,
  diskWaitPoll,
  diskZone,
  nextDiskWait,
  normalizeDiskBands,
} from './resources-disk-bands';
import { parseDiskCommand, runDiskCommand } from './resources-disk-command';
import {
  type DiskGate,
  diskGate,
  resourceDiskStatus,
} from './resources-disk-gate';
import { queuedResourceCommand, resourceQueueStatus } from './resources-queue';
import { withAdmission } from './resources-slots';
import { installResourceShims } from './resources-setup';
import {
  renderResourceStatus,
  resourceStatusDetails,
} from './resources-status';

const GiB = 1024 ** 3;
const bands = defaultDiskBands;
const lines = {
  low: { bytes: 15 * GiB, percent: 0, inodePercent: 5 },
  resume: { bytes: 18 * GiB, percent: 0 },
};
const probe = (freeGiB: number, inodeFreePercent = 50) => ({
  freeBytes: freeGiB * GiB,
  totalBytes: 460 * GiB,
  inodeFreePercent,
});
const volume = (freeGiB: number) => async () => probe(freeGiB);

let home = '';
let output: string[] = [];
const poll = { ...diskWaitPoll };
beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'ttr-disk-bands-')));
  output = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((text) => {
    output.push(String(text));
    return true;
  });
  diskWaitPoll.ms = 25;
});
afterEach(async () => {
  Object.assign(diskWaitPoll, poll);
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});

const configure = async (config: Partial<ResourceConfig>) =>
  atomicJson(join(home, 'config.json'), {
    ...defaultResourceConfig(),
    ...config,
  });
const banded = () => ({ bands, home });

describe('disk levels', () => {
  it.each([
    [35, false, 'full'],
    [34.9, false, 'gentle'],
    [15, false, 'gentle'],
    [14.9, false, 'wait'],
    [17.9, true, 'wait'],
    [18, true, 'gentle'],
    [40, true, 'full'],
  ])('%s GiB free, ran low before: %s -> %s', (free, ranLow, zone) => {
    expect(diskZone(probe(free), bands, lines, ranLow).zone).toBe(zone);
  });

  it('waits for inodes too', () => {
    expect(diskZone(probe(100, 4), bands, lines, false).zone).toBe('wait');
  });

  it('never takes a low line below 15 GiB and keeps the levels in order', () => {
    const warn = vi.fn();
    expect(
      normalizeDiskBands({ fullGiB: 5, lowGiB: 1, resumeGiB: 2 }, warn)
    ).toEqual({ fullGiB: 16, lowGiB: 15, resumeGiB: 16, maxWaitMinutes: 240 });
    expect(warn).toHaveBeenCalledTimes(3);
    expect(normalizeDiskBands({}, warn)).toEqual(bands);
    expect(normalizeDiskBands({ lowGiB: 'x' }, warn)).toBeUndefined();
  });

  it('leaves a host without the setting unchanged', async () => {
    expect(normalizeResourceConfig(defaultResourceConfig()).diskBands).toBe(
      undefined
    );
    expect(await diskGate(home, {}, volume(30))).toMatchObject({
      admit: false,
    });
    expect(() =>
      normalizeResourceConfig({ ...defaultResourceConfig(), diskBands: 1 })
    ).toThrow('diskBands');
  });
});

describe('disk gate with levels', () => {
  const free = (gib: number, env: NodeJS.ProcessEnv = {}) =>
    diskGate(home, env, volume(gib), banded());

  it('remembers a volume that ran low until the resume line', async () => {
    expect(await free(17)).toMatchObject({ admit: true });
    expect(await free(14)).toMatchObject({ admit: false, unknown: false });
    expect(await free(17)).toMatchObject({ admit: false, resumeGiB: 18 });
    expect(await free(18)).toMatchObject({ admit: true });
    expect(await free(17)).toMatchObject({ admit: true });
  });

  it('lets an explicit TTR_STORAGE_RECOVER_FREE win', async () => {
    const env = { TTR_STORAGE_RECOVER_FREE: '24GiB' };
    await free(14, env);
    expect(await free(23, env)).toMatchObject({ admit: false, resumeGiB: 24 });
    expect(await free(24, env)).toMatchObject({ admit: true });
  });

  it('lets an explicit floor raise the low line', async () => {
    expect(await free(55, { TTR_RESOURCES_MIN_FREE_GIB: '60' })).toMatchObject({
      admit: false,
    });
  });

  it('uses the active floor for both admission and status', async () => {
    vi.spyOn(override, 'authorizeDiskException').mockResolvedValue(false);
    const env = { TTR_RESOURCES_MIN_FREE_GIB: '25' };
    expect(await free(20, env)).toMatchObject({ admit: false });
    expect(await free(27, env)).toMatchObject({ admit: true });
    const status = await resourceDiskStatus(home, env, banded(), volume(20));
    expect(status).toMatchObject({
      admit: false,
      floorGiB: 25,
    });
    expect(await diskGate(home, env, volume(30))).toMatchObject({
      admit: false,
    });
  });

  it('keeps a waiting ticket latched across overrides', async () => {
    await free(14);
    const other = await free(17, { TTR_STORAGE_RECOVER_FREE: '16GiB' });
    expect(other).toMatchObject({ admit: true });
    expect(
      await diskGate(home, {}, volume(17), { ...banded(), waiting: true })
    ).toMatchObject({ admit: false, resumeGiB: 18 });
  });

  it('treats explicit custom Node builds as heavy on bypass', async () => {
    await configure({ diskBands: bands });
    const previous = process.exitCode;
    vi.stubEnv('TTR_RESOURCES_HOME', home);
    vi.stubEnv('TTR_RESOURCES_BYPASS', '1');
    vi.stubEnv('TTR_RESOURCES_IGNORE_DISK', undefined);
    vi.spyOn(override, 'authorizeDiskException').mockResolvedValue(false);
    vi.spyOn(gate, 'diskGate').mockResolvedValue({
      admit: false,
      unknown: false,
      reason: 'low disk',
    });
    try {
      await runResourcesCommand(['run', '--', 'node', 'custom-build.js']);
      expect(process.exitCode).toBe(75);
      expect(output.join('')).toContain('cannot wait');
    } finally {
      process.exitCode = previous;
      vi.unstubAllEnvs();
    }
  });

  it('still refuses a volume it cannot read', async () => {
    const unknown = async () => {
      throw Object.assign(new Error('x'), { code: 'EIO' });
    };
    expect(
      await bandedDiskAdmission(home, {}, banded(), unknown)
    ).toMatchObject({ refuse: true, pressure: 'unknown' });
  });

  it('accepts a heavy job on a low volume and marks it as waiting', async () => {
    expect(
      await bandedDiskAdmission(home, {}, banded(), volume(10))
    ).toMatchObject({ refuse: false, waits: expect.stringContaining('18.0') });
  });

  it('reads status without changing which volumes ran low', async () => {
    const status = (gib: number) =>
      resourceDiskStatus(home, {}, banded(), volume(gib));
    expect(await status(10)).toMatchObject({ zone: 'wait', admit: false });
    expect(await status(17)).toMatchObject({ zone: 'gentle', floorGiB: 15 });
  });

  it('refuses only heavy commands that skip the queue on a low volume', async () => {
    // The real volume of the test machine is far above this low line or far
    // below it, whichever is asked for.
    const low = {
      ...bands,
      lowGiB: 90_000,
      resumeGiB: 90_001,
      fullGiB: 90_002,
    };
    const blocked = (heavy: boolean) =>
      bypassDiskBlocked(home, {}, [], { disk: { bands: low, home }, heavy });
    expect(await blocked(false)).toBe(false);
    expect(output).toEqual([]);
    expect(await blocked(true)).toBe(true);
    expect(output.join('')).toContain('cannot wait');
  });
});

describe('queue with disk levels', () => {
  const job = (
    script: string,
    check: (path: string) => Promise<DiskGate>,
    lanes = 1
  ) =>
    queuedResourceCommand(
      home,
      process.execPath,
      ['-e', script],
      { ...process.env, TTR_RESOURCES_IGNORE_DISK: undefined },
      true,
      lanes,
      undefined,
      async () => ({ eligible: true, reason: '' }),
      check
    );
  const low: DiskGate = {
    admit: false,
    unknown: false,
    reason:
      '10.0 GiB free on the job volume; heavy jobs start again at 18.0 GiB',
    freeGiB: 10,
    resumeGiB: 18,
  };
  const touch = (path: string) =>
    `require('node:fs').writeFileSync(${JSON.stringify(path)},String(require('node:os').getPriority()))`;
  const until = async (ready: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 400; i++) {
      if (await ready()) return;
      await sleep(25);
    }
    throw new Error('timed out');
  };
  const waiters = async () => (await resourceQueueStatus(home)).waiting;

  it(
    'waits visibly on low disk and starts by itself when space is back',
    { timeout: 25_000 },
    async () => {
      await configure({ diskBands: bands });
      const marker = join(home, 'started');
      let gate = low;
      const check = vi.fn(async () => gate);
      const running = job(touch(marker), check);
      // The first probe writes the ticket before it prints the deadline.
      await until(() => check.mock.calls.length >= 2);
      const waiting = await waiters();
      expect(waiting[0]?.diskWait).toMatchObject({
        freeGiB: 10,
        resumeGiB: 18,
      });
      const { waitingDetails } = await resourceStatusDetails({
        owners: [],
        ownerSlots: [],
        waiting,
      });
      const text = renderResourceStatus({
        enabled: true,
        machine: { memoryGiB: 1, cpus: 1 },
        limits: { turboConcurrency: 1, vitestWorkers: 1 },
        laneCount: 1,
        maxLanes: 1,
        effectiveLanes: 1,
        occupied: 0,
        burst: { eligible: false, reason: '' },
        ownerDetails: [],
        waitingDetails,
        warnings: [],
      });
      expect(text).toContain('10.0 GiB free');
      expect(text).toMatch(/gives up at \d{4}-\d\d-\d\d \d\d:\d\d/u);
      expect(output.join('')).toMatch(/gives up at \d{4}/u);
      await expect(readFile(marker)).rejects.toThrow();
      gate = { admit: true, freeGiB: 40 };
      expect(await running).toBe(0);
      expect(await readFile(marker, 'utf8')).toMatch(/^-?\d+$/u);
      expect(await waiters()).toEqual([]);
      expect(
        output.filter((line) => line.includes('waiting for'))
      ).toHaveLength(1);
    }
  );

  it.each([
    { low: 30, request: 25, blocked: 20, ready: 26, off: false },
    { low: 60, request: 55, blocked: 52, ready: 55, off: true },
  ])(
    'reapplies the $request GiB floor after policy change (off=$off)',
    { timeout: 25_000 },
    async ({ low, request, blocked, ready, off }) => {
      await installResourceShims(home);
      await configure({
        diskBands: {
          ...bands,
          fullGiB: low + 10,
          lowGiB: low,
          resumeGiB: low + 3,
        },
      });
      const previous = process.exitCode;
      vi.stubEnv('TTR_RESOURCES_HOME', home);
      vi.stubEnv('TTR_RESOURCES_MIN_FREE_GIB', String(request));
      vi.stubEnv('TTR_RESOURCES_BYPASS', undefined);
      vi.stubEnv('TTR_RESOURCES_IGNORE_DISK', undefined);
      vi.stubEnv('TTR_STORAGE_RECOVER_FREE', undefined);
      vi.stubEnv('TTR_STORAGE_RECOVER_FREE_PERCENT', undefined);
      vi.spyOn(override, 'authorizeDiskException').mockResolvedValue(false);
      const realGate = gate.diskGate;
      const decisions: boolean[] = [];
      vi.spyOn(gate, 'diskGate').mockImplementation(
        async (path, env, _probe, disk) => {
          const changed = off ? !disk : disk?.bands.lowGiB === 15;
          const free = changed && decisions.length ? ready : blocked;
          const result = await realGate(path, env, volume(free), disk);
          if (changed) decisions.push(result.admit);
          if (disk?.waiting && !changed)
            await configure(off ? {} : { diskBands: bands });
          return result;
        }
      );
      try {
        await runResourcesCommand([
          'run',
          '--ignore-pressure',
          '--',
          process.execPath,
          '-e',
          'process.exit(process.env.TTR_RESOURCES_MIN_FREE_GIB ? 1 : 0)',
        ]);
        expect(decisions.slice(0, 2)).toEqual([false, true]);
        expect(process.exitCode).toBe(0);
      } finally {
        process.exitCode = previous;
        vi.unstubAllEnvs();
      }
    }
  );

  it('discards a probe when the operator turns bands off', async () => {
    await configure({ diskBands: bands });
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let probes = 0;
    const result = job('', async () => {
      if (++probes === 1) {
        started.resolve();
        await resume.promise;
        return { admit: true, freeGiB: 20 };
      }
      return { admit: true, freeGiB: 80 };
    });
    await started.promise;
    try {
      await configure({});
    } finally {
      resume.resolve();
    }
    expect(await result).toBe(0);
    expect(probes).toBeGreaterThan(1);
  });

  it('gives up with exit 75 and leaves the queue after the maximum wait', async () => {
    await configure({ diskBands: bands });
    diskWaitPoll.ms = 1_000;
    const running = job('', async () => low);
    await until(async () => Boolean((await waiters())[0]?.diskWait));
    // Move the clock while the job sleeps, not while it holds the queue lock.
    await sleep(200);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now');
    clock.mockReturnValue(now + 241 * 60_000);
    expect(await running).toBe(75);
    clock.mockRestore();
    expect(output.join('')).toContain('gave up after waiting 240 minutes');
    expect(await waiters()).toEqual([]);
  });

  it(
    'keeps a low fixed-floor waiter out of FIFO after bands turn off',
    { timeout: 25000 },
    async () => {
      await configure({
        diskBands: { ...bands, lowGiB: 60, resumeGiB: 63, fullGiB: 70 },
      });
      const marker = join(home, 'blocked');
      let fixedProbes = 0;
      const running = job(touch(marker), async (path) => {
        if ((await readResourceConfig(home))?.diskBands) return low;
        fixedProbes++;
        return diskGate(path, { TTR_RESOURCES_MIN_FREE_GIB: '55' }, volume(52));
      });
      try {
        await until(async () => Boolean((await waiters())[0]?.diskWait));
        const original = (await waiters())[0]!.diskWait!;
        await configure({});
        await until(() => fixedProbes >= 2);
        const healthy = job('', async () => ({ admit: true, freeGiB: 90 }));
        try {
          expect(
            await Promise.race([healthy, sleep(3000).then(() => 'blocked')])
          ).toBe(0);
          expect((await waiters())[0]?.diskWait?.until).toBe(original.until);
          vi.spyOn(Date, 'now').mockReturnValue(Date.parse(original.until));
          expect(await running).toBe(75);
          await expect(readFile(marker)).rejects.toThrow();
          expect(await waiters()).toEqual([]);
        } finally {
          if ((await waiters()).length) process.emit('SIGTERM', 'SIGTERM');
          await healthy;
        }
      } finally {
        if ((await waiters()).length) process.emit('SIGTERM', 'SIGTERM');
        await running;
      }
    }
  );

  it('rejects the first successful disk probe returned after expiry', async () => {
    await configure({ diskBands: bands });
    const marker = join(home, 'late');
    let first = true;
    const running = job(touch(marker), async () => {
      if (first) {
        first = false;
        return low;
      }
      const wait = (await waiters())[0]!.diskWait!;
      vi.spyOn(Date, 'now').mockReturnValue(Date.parse(wait.until) + 1);
      return { admit: true, freeGiB: 90 };
    });
    expect(await running).toBe(75);
    await expect(readFile(marker)).rejects.toThrow();
    expect(await waiters()).toEqual([]);
  });

  it.each(['first refusal', 'recovery'])(
    'expires during admission lock contention on %s',
    { timeout: 15000 },
    async (phase) => {
      await configure({ diskBands: bands });
      const locked = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let holder: Promise<unknown> | undefined;
      let probes = 0;
      const running = job('', async () => {
        if (phase === 'recovery' && probes++ === 0) return low;
        holder = withAdmission(home, async () => {
          locked.resolve();
          await release.promise;
        });
        await locked.promise;
        return phase === 'recovery' ? { admit: true, freeGiB: 90 } : low;
      });
      try {
        await locked.promise;
        await sleep(100);
        vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 241 * 60_000);
        expect(
          await Promise.race([running, sleep(2000).then(() => 'blocked')])
        ).toBe(75);
        expect(await waiters()).toEqual([]);
      } finally {
        release.resolve();
        await holder;
        await running;
      }
    }
  );

  it(
    'keeps a recovered gentle waiter ahead of a newer healthy follower',
    { timeout: 30000 },
    async () => {
      await configure({
        diskBands: bands,
        validationLanes: 2,
        maxValidationLanes: 2,
        vitestWorkers: 1,
        buildJobs: 1,
      });
      const started = join(home, 'busy');
      const release = join(home, 'release');
      const order = join(home, 'order');
      const append = (name: string) =>
        `require('node:fs').appendFileSync(${JSON.stringify(order)},'${name}')`;
      const healthy = async () => ({ admit: true as const, freeGiB: 90 });
      const busy = job(
        `${touch(started)};const t=setInterval(()=>{if(require('node:fs').existsSync(${JSON.stringify(release)}))clearInterval(t)},20)`,
        healthy,
        2
      );
      let a: Promise<number> | undefined;
      let b: Promise<number> | undefined;
      try {
        await until(() =>
          readFile(started).then(
            () => true,
            () => false
          )
        );
        let checks = 0;
        a = job(
          append('A'),
          async () =>
            ++checks === 1
              ? low
              : { admit: true, freeGiB: 20, gentle: 'gentle' },
          2
        );
        await until(async () => checks >= 2 && !(await waiters())[0]?.diskWait);
        b = job(append('B'), healthy, 2);
        await sleep(500);
        await expect(readFile(order)).rejects.toThrow();
        await writeFile(release, '');
        expect(await a).toBe(0);
        expect(await b).toBe(0);
        expect([...(await readFile(order, 'utf8'))].sort()).toEqual(['A', 'B']);
      } finally {
        await writeFile(release, '');
        await Promise.all([busy, a, b]);
      }
    }
  );

  it('rechecks recovery before claim and keeps the original deadline on relapse', async () => {
    await configure({ diskBands: bands });
    let checks = 0;
    let untilAt = '';
    const running = job('', async () => {
      checks++;
      if (checks === 2) {
        untilAt = (await waiters())[0]!.diskWait!.until;
        return { admit: true, freeGiB: 90 };
      }
      if (checks === 4) {
        expect((await waiters())[0]?.diskWait?.until).toBe(untilAt);
        vi.spyOn(Date, 'now').mockReturnValue(Date.parse(untilAt));
      }
      return low;
    });
    expect(await running).toBe(75);
    expect(checks).toBe(4);
  });

  it('can be cancelled while it waits', async () => {
    await configure({ diskBands: bands });
    diskWaitPoll.ms = 60_000;
    const running = job('', async () => low);
    await until(async () => Boolean((await waiters())[0]?.diskWait));
    process.emit('SIGTERM', 'SIGTERM');
    expect(await running).toBe(143);
    expect(await waiters()).toEqual([]);
  });

  it(
    'does not hold up a job on a volume with space',
    { timeout: 25_000 },
    async () => {
      await configure({ diskBands: bands });
      let gate = low;
      const waiting = job('', async () => gate);
      await until(async () => Boolean((await waiters())[0]?.diskWait));
      expect(await job('', async () => ({ admit: true, freeGiB: 90 }))).toBe(0);
      expect(await waiters()).toHaveLength(1);
      gate = { admit: true, freeGiB: 90 };
      expect(await waiting).toBe(0);
    }
  );

  it(
    'runs one job at a time at low priority between the lines',
    { timeout: 40_000 },
    async () => {
      await configure({
        diskBands: bands,
        validationLanes: 2,
        maxValidationLanes: 2,
        vitestWorkers: 1,
        buildJobs: 1,
      });
      const release = join(home, 'release');
      const first = join(home, 'first');
      const second = join(home, 'second');
      const gentle: DiskGate = {
        admit: true,
        freeGiB: 20,
        gentle: '20.0 GiB free on the job volume',
      };
      const a = job(
        `${touch(first)};const t=setInterval(()=>{if(require('node:fs').existsSync(${JSON.stringify(release)}))clearInterval(t)},20)`,
        async () => gentle,
        2
      );
      await until(() =>
        readFile(first).then(
          () => true,
          () => false
        )
      );
      const check = vi.fn(async () => gentle);
      const b = job(touch(second), check, 2);
      await until(() => check.mock.calls.length > 0);
      await sleep(500);
      await expect(readFile(second)).rejects.toThrow();
      await writeFile(release, '');
      expect(await a).toBe(0);
      expect(await b).toBe(0);
      expect(Number(await readFile(first, 'utf8'))).toBe(
        constants.priority.PRIORITY_LOW
      );
      expect(output.join('')).toContain('gently');
    }
  );

  it('counts the maximum wait from the first refusal', () => {
    const first = nextDiskWait(undefined, low, bands, 0)!;
    expect(first.until).toBe(new Date(240 * 60_000).toISOString());
    expect(nextDiskWait(first, low, bands, 239 * 60_000)?.since).toBe(
      first.since
    );
    expect(nextDiskWait(first, low, undefined, 60_000)?.until).toBe(
      first.until
    );
    expect(
      nextDiskWait(first, low, { ...bands, maxWaitMinutes: 300 }, 60_000)?.until
    ).toBe(first.until);
    expect(nextDiskWait(first, low, bands, 240 * 60_000)).toBeUndefined();
  });
});

describe('ttr resources disk', () => {
  it('switches the levels on and off and keeps the other settings', async () => {
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    await mkdir(home, { recursive: true });
    await configure({ allowIgnoreDisk: false, roots: [home] });
    await runDiskCommand(home, ['disk', '--on', '--max-wait', '90m']);
    expect(await readResourceConfig(home)).toMatchObject({
      diskBands: { ...bands, maxWaitMinutes: 90 },
      allowIgnoreDisk: false,
      roots: [home],
    });
    await runDiskCommand(home, ['disk', '--off']);
    expect((await readResourceConfig(home))?.diskBands).toBeUndefined();
  });

  it('refuses unsafe or unclear input', () => {
    for (const options of [
      ['--bands', '35,10,18'],
      ['--bands', '35,15,15'],
      ['--bands', '16,15,18'],
      ['--bands', '35,15'],
      ['--on', '--off'],
      ['--max-wait', '1h'],
      ['--max-wait', '30d'],
      ['--on', '--max-wait', '1000h'],
    ])
      expect(() => parseDiskCommand(['disk', ...options], undefined)).toThrow();
    expect(parseDiskCommand(['disk'], bands)).toBeUndefined();
    expect(
      parseDiskCommand(['disk', '--bands', '50,20,25'], undefined)?.bands
    ).toMatchObject({ fullGiB: 50, lowGiB: 20, resumeGiB: 25 });
  });
});
