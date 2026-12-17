import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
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
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runResourcesCommand } from './resources';
import { atomicJson, defaultResourceConfig } from './resources-config';
import { queuedResourceCommand, resourceQueueStatus } from './resources-queue';
import {
  newOwner,
  occupancy,
  releaseSlot,
  withAdmission,
} from './resources-slots';
import {
  bun,
  crossProcessTimeout,
  exists,
  fixturePath,
  jsLiteral,
  until,
} from './resources-test-fixtures';

const homes: string[] = [];
const deadPid = 2147483647;

async function tempHome(lanes: 1 | 2 = 2) {
  const home = await realpath(
    await mkdtemp(join(tmpdir(), 'ttr-wedge-recovery-'))
  );
  homes.push(home);
  await atomicJson(join(home, 'config.json'), {
    ...defaultResourceConfig(),
    roots: [home],
    validationLanes: lanes,
    maxValidationLanes: lanes,
    vitestWorkers: 2,
    buildJobs: 2,
  });
  return home;
}

async function deadChildPid() {
  const child = spawn(process.execPath, ['-e', 'process.exit(0)'], {
    stdio: 'ignore',
  });
  const pid = child.pid;
  if (!pid) throw new Error('Failed to spawn throwaway child for dead PID');
  await once(child, 'exit');
  return pid;
}

async function wedgeAdmissionWithLegacyFence(home: string) {
  const admission = join(home, 'admission');
  await mkdir(admission, { recursive: true, mode: 0o700 });
  await atomicJson(join(admission, 'owner.json'), {
    ...newOwner('admission'),
    pid: deadPid,
  });
  await writeFile(join(admission, 'reclaim'), '', { mode: 0o600 });
  return admission;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  process.exitCode = 0;
  for (const home of homes.splice(0))
    await rm(home, { recursive: true, force: true });
});

describe('F-1240: hung child-exited wrapper recovery', () => {
  it(
    'exits 0 and retires its owned slot when the child exits 0 while admission is wedged',
    { timeout: crossProcessTimeout },
    async () => {
      const home = await tempHome(1);
      const started = join(home, 'child.started');
      const finish = join(home, 'child.finish');
      const script = join(home, 'work.cjs');
      await writeFile(
        script,
        `const fs = require('node:fs');
fs.writeFileSync(${jsLiteral(started)}, String(process.pid), { mode: 0o600 });
const poll = setInterval(() => {
  if (fs.existsSync(${jsLiteral(finish)})) {
    clearInterval(poll);
    process.exit(0);
  }
}, 15);
`,
        { mode: 0o600 }
      );
      const stderrChunks: string[] = [];
      const stderrSpy = vi
        .spyOn(process.stderr, 'write')
        .mockImplementation((chunk) => {
          stderrChunks.push(String(chunk));
          return true;
        });

      const job = queuedResourceCommand(
        home,
        process.execPath,
        [script],
        { ...process.env, TTR_RESOURCES_HOME: home },
        true,
        1,
        async () => ({ blocked: false, reason: null }),
        undefined,
        async () => ({ admit: true, freeGiB: 100 })
      );

      try {
        await until(() => exists(started));
        await wedgeAdmissionWithLegacyFence(home);
        await writeFile(finish, 'go', { mode: 0o600 });

        const outcome = await Promise.race([
          job.then((code) => ({ kind: 'exited' as const, code })),
          sleep(8_000, { kind: 'hung' as const, code: -1 }),
        ]);

        expect(outcome).toEqual({ kind: 'exited', code: 0 });
        expect((await occupancy(home)).occupied).toEqual([]);
        const slotEntries = await readdir(join(home, 'slots'));
        expect(slotEntries.filter((name) => name !== 'budget-v3')).toEqual([]);
        expect(stderrChunks.join('')).toContain('retired owned slot directly');
      } finally {
        stderrSpy.mockRestore();
        await rm(join(home, 'admission'), { recursive: true, force: true });
        await writeFile(finish, 'go', { mode: 0o600 }).catch(() => {});
        await job.catch(() => {});
      }
    }
  );

  it(
    'preserves child exit 0 and retires its owned slot when admission mutex is malformed',
    { timeout: crossProcessTimeout },
    async () => {
      const home = await tempHome(1);
      const started = join(home, 'child.started');
      const finish = join(home, 'child.finish');
      const script = join(home, 'work.cjs');
      await writeFile(
        script,
        `const fs = require('node:fs');
fs.writeFileSync(${jsLiteral(started)}, String(process.pid), { mode: 0o600 });
const poll = setInterval(() => {
  if (fs.existsSync(${jsLiteral(finish)})) {
    clearInterval(poll);
    process.exit(0);
  }
}, 15);
`,
        { mode: 0o600 }
      );
      const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

      const job = queuedResourceCommand(
        home,
        process.execPath,
        [script],
        { ...process.env, TTR_RESOURCES_HOME: home },
        true,
        1,
        async () => ({ blocked: false, reason: null }),
        undefined,
        async () => ({ admit: true, freeGiB: 100 })
      );

      try {
        await until(() => exists(started));
        await mkdir(join(home, 'admission'), { recursive: true, mode: 0o700 });
        await writeFile(join(home, 'admission', 'owner.json'), '{malformed', {
          mode: 0o600,
        });
        await writeFile(finish, 'go', { mode: 0o600 });

        const code = await job;
        expect(code).toBe(0);
        expect((await occupancy(home)).occupied).toEqual([]);
      } finally {
        stderrSpy.mockRestore();
        await rm(join(home, 'admission'), { recursive: true, force: true });
        await writeFile(finish, 'go', { mode: 0o600 }).catch(() => {});
        await job.catch(() => {});
      }
    }
  );

  it(
    'direct slot-release fallback never removes a foreign token or foreign PID slot',
    { timeout: 15_000 },
    async () => {
      const home = await tempHome(2);
      await wedgeAdmissionWithLegacyFence(home);
      const ownSlot = join(home, 'slots', '0');
      const ownOwner = newOwner('own-slot');
      await atomicJson(join(ownSlot, 'owner.json'), ownOwner);

      const foreignSlot = join(home, 'slots', '1');
      const foreignOwner = { ...newOwner('foreign-slot'), pid: deadPid };
      await atomicJson(join(foreignSlot, 'owner.json'), foreignOwner);

      const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      try {
        await releaseSlot(home, ownSlot, 'wrong-token', 150);
        expect(await exists(join(ownSlot, 'owner.json'))).toBe(true);

        await releaseSlot(home, foreignSlot, foreignOwner.token, 150);
        expect(await exists(join(foreignSlot, 'owner.json'))).toBe(true);
      } finally {
        stderrSpy.mockRestore();
      }
    }
  );
});

describe('F-1240: stale reclaim fence recovery', () => {
  it('reclaim --apply recovers dead admission owner with a dead-creator reclaim fence', async () => {
    const home = await tempHome(1);
    const gonePid = await deadChildPid();
    const slot = join(home, 'slots', '0');
    await atomicJson(join(slot, 'owner.json'), {
      ...newOwner('dead-job'),
      pid: gonePid,
      childPid: gonePid,
    });
    const admission = join(home, 'admission');
    await mkdir(admission, { recursive: true, mode: 0o700 });
    await atomicJson(join(admission, 'owner.json'), {
      ...newOwner('admission'),
      pid: gonePid,
    });
    await writeFile(
      join(admission, 'reclaim'),
      JSON.stringify({
        pid: gonePid,
        processStart: null,
        lockedAt: new Date(Date.now() - 60_000).toISOString(),
        token: randomUUID(),
      }),
      { mode: 0o600 }
    );

    vi.stubEnv('TTR_RESOURCES_HOME', home);
    const out: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      out.push(String(chunk));
      return true;
    });

    await runResourcesCommand(['reclaim', '--apply']);
    expect(out.join('')).toContain(`Reclaimed ${slot}`);
    expect((await occupancy(home)).occupied).toEqual([]);
    expect(await exists(admission)).toBe(false);
  });

  it(
    'takes over a reclaim fence whose creator PID is a zombie while keeping live and unprobed owners exclusive',
    { timeout: crossProcessTimeout },
    async () => {
      const home = await tempHome(1);
      const runner = join(home, 'zombie-fence.ts');
      const slotsModule = jsLiteral(resolve('src/cli/resources-slots.ts'));
      await writeFile(
        runner,
        `import { mock } from 'bun:test';
import * as cp from 'node:child_process';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const originalExecFileSync = cp.execFileSync;
const originalReadFileSync = fs.readFileSync;
const selfProcStat = '/proc/' + process.pid + '/stat';
let psStat = 'Z+';
mock.module('node:child_process', () => ({
  ...cp,
  execFileSync: (file, args, opts) => {
    if (Array.isArray(args) && args.includes('stat=')) {
      if (psStat === 'THROW') throw new Error('ps unavailable');
      return psStat + '\\n';
    }
    return originalExecFileSync(file, args, opts);
  },
}));
mock.module('node:fs', () => ({
  ...fs,
  readFileSync: (target, ...rest) => {
    if (String(target) === selfProcStat) {
      if (psStat === 'THROW') throw new Error('proc unavailable');
      return process.pid + ' (bun) ' + psStat[0] + ' 1 ' + process.pid + ' ' + process.pid + ' 0 -1 4194304 0 0 0 0 0 0 0 0 20 0 1 0 12345 0 0\\n';
    }
    return originalReadFileSync(target, ...rest);
  },
}));

const { withAdmission } = await import(${slotsModule});
const home = ${jsLiteral(home)};
const admission = join(home, 'admission');

function seedFence() {
  fs.mkdirSync(admission, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    join(admission, 'owner.json'),
    JSON.stringify({
      scheduler: 2,
      pid: 2147483647,
      token: randomUUID(),
      cwd: home,
      tool: 'admission',
      queuedAt: new Date().toISOString(),
    }),
    { mode: 0o600 }
  );
  fs.writeFileSync(
    join(admission, 'reclaim'),
    JSON.stringify({
      pid: process.pid,
      processStart: null,
      lockedAt: new Date().toISOString(),
      token: randomUUID(),
    }),
    { mode: 0o600 }
  );
}

const bounded = () => { let n = 0; return () => ++n > 5; };

// 1. Live sleeping creator -> must NOT take over.
psStat = 'S+';
seedFence();
const liveResult = await withAdmission(home, async () => 'unsafe', bounded(), 'setup');

// 2. probe unavailable -> fail closed, must NOT take over.
psStat = 'THROW';
const probeFailResult = await withAdmission(home, async () => 'unsafe', bounded(), 'setup');

// 3. Zombie creator -> provably dead, MUST take over and retire admission.
psStat = 'Z+';
const zombieResult = await withAdmission(home, async () => 'recovered', bounded(), 'setup');

console.log(JSON.stringify({
  liveResult: liveResult ?? null,
  probeFailResult: probeFailResult ?? null,
  zombieResult: zombieResult ?? null,
  admissionExistsAfter: fs.existsSync(admission),
}));
`,
        { mode: 0o600 }
      );
      const child = spawn(bun, [runner], {
        env: { PATH: fixturePath, HOME: home, TTR_RESOURCES_HOME: home },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => {
        out += String(d);
      });
      child.stderr.on('data', (d) => {
        err += String(d);
      });
      try {
        const outcome = await Promise.race([
          once(child, 'exit').then(([code]) => ({
            kind: 'exited' as const,
            code,
          })),
          sleep(15_000, { kind: 'timeout' as const, code: -1 }),
        ]);
        expect(outcome.kind, err).toBe('exited');
        expect(outcome.code, err).toBe(0);
      } finally {
        if (child.exitCode === null && child.signalCode === null)
          child.kill('SIGKILL');
      }
      expect(JSON.parse(out)).toEqual({
        liveResult: null,
        probeFailResult: null,
        zombieResult: 'recovered',
        admissionExistsAfter: false,
      });
    }
  );

  it(
    'keeps unidentified legacy empty reclaim fence fail-closed while emitting a diagnostic warning',
    { timeout: 15_000 },
    async () => {
      const home = await tempHome(1);
      const admission = await wedgeAdmissionWithLegacyFence(home);
      const stderrChunks: string[] = [];
      vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
        stderrChunks.push(String(chunk));
        return true;
      });

      const start = Date.now();
      const res = await withAdmission(
        home,
        async () => 'unsafe',
        () => Date.now() - start > 2_500,
        'setup'
      );
      expect(res).toBeUndefined();
      expect(await readFile(join(admission, 'reclaim'), 'utf8')).toBe('');
      expect(stderrChunks.join('')).toContain('reclaim fence');
    }
  );

  it(
    'throttles diagnostic ps probes against a live admission holder and recovers a zombie admission owner',
    { timeout: crossProcessTimeout },
    async () => {
      const home = await tempHome(1);
      const runner = join(home, 'throttle-and-zombie-owner.ts');
      const slotsModule = jsLiteral(resolve('src/cli/resources-slots.ts'));
      await writeFile(
        runner,
        `import { mock } from 'bun:test';
import * as cp from 'node:child_process';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const originalExecFileSync = cp.execFileSync;
const originalReadFileSync = fs.readFileSync;
const selfProcStat = '/proc/' + process.pid + '/stat';
let psStat = 'S+';
let psCalls = 0;
mock.module('node:child_process', () => ({
  ...cp,
  execFileSync: (file, args, opts) => {
    if (Array.isArray(args) && args.includes('stat=')) {
      psCalls++;
      return psStat + '\\n';
    }
    return originalExecFileSync(file, args, opts);
  },
}));
mock.module('node:fs', () => ({
  ...fs,
  readFileSync: (target, ...rest) => {
    if (String(target) === selfProcStat) {
      psCalls++;
      return process.pid + ' (bun) ' + psStat[0] + ' 1 ' + process.pid + ' ' + process.pid + ' 0 -1 4194304 0 0 0 0 0 0 0 0 20 0 1 0 12345 0 0\\n';
    }
    return originalReadFileSync(target, ...rest);
  },
}));

const { withAdmission } = await import(${slotsModule});
const home = ${jsLiteral(home)};
const admission = join(home, 'admission');
fs.mkdirSync(admission, { recursive: true, mode: 0o700 });
fs.writeFileSync(
  join(admission, 'owner.json'),
  JSON.stringify({
    scheduler: 2,
    pid: process.pid,
    token: randomUUID(),
    cwd: home,
    tool: 'admission',
    queuedAt: new Date().toISOString(),
  }),
  { mode: 0o600 }
);

// Wait 2.8s against a live admission holder: zombie probes must be throttled (not ~30/sec).
const startLive = Date.now();
const liveRes = await withAdmission(
  home,
  async () => 'unsafe',
  () => Date.now() - startLive > 2_800,
  'setup'
);
const livePsCalls = psCalls;

// Now the admission owner becomes a zombie: once the diagnostic interval elapses,
// reclaimMutex must recover it.
psStat = 'Z+';
const startZombie = Date.now();
const zombieRes = await withAdmission(
  home,
  async () => 'recovered-zombie-owner',
  () => Date.now() - startZombie > 3_500,
  'setup'
);

console.log(JSON.stringify({
  liveRes: liveRes ?? null,
  livePsCalls,
  zombieRes: zombieRes ?? null,
  admissionExistsAfter: fs.existsSync(admission),
}));
`,
        { mode: 0o600 }
      );
      const child = spawn(bun, [runner], {
        env: { PATH: fixturePath, HOME: home, TTR_RESOURCES_HOME: home },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => {
        out += String(d);
      });
      child.stderr.on('data', (d) => {
        err += String(d);
      });
      try {
        const outcome = await Promise.race([
          once(child, 'exit').then(([code]) => ({
            kind: 'exited' as const,
            code,
          })),
          sleep(20_000, { kind: 'timeout' as const, code: -1 }),
        ]);
        expect(outcome.kind, err).toBe('exited');
        expect(outcome.code, err).toBe(0);
      } finally {
        if (child.exitCode === null && child.signalCode === null)
          child.kill('SIGKILL');
      }
      const parsed = JSON.parse(out) as {
        liveRes: string | null;
        livePsCalls: number;
        zombieRes: string | null;
        admissionExistsAfter: boolean;
      };
      expect(parsed.liveRes).toBeNull();
      expect(parsed.livePsCalls).toBeLessThanOrEqual(2);
      expect(parsed.zombieRes).toBe('recovered-zombie-owner');
      expect(parsed.admissionExistsAfter).toBe(false);
    }
  );
});

describe('F-1240: status flags dead slots and wedged admission read-only', () => {
  it('flags dead slots in JSON and text output alongside live owners without mutating state', async () => {
    const home = await tempHome(2);
    const liveSlot = join(home, 'slots', '0');
    const deadSlot = join(home, 'slots', '1');
    const liveOwner = newOwner('vitest', 'vitest run');
    const deadOwner = {
      ...newOwner('turbo', 'turbo run test'),
      pid: deadPid,
      childPid: deadPid,
    };
    await atomicJson(join(liveSlot, 'owner.json'), liveOwner);
    await atomicJson(join(deadSlot, 'owner.json'), deadOwner);
    await wedgeAdmissionWithLegacyFence(home);

    const queueStatus = await resourceQueueStatus(home, 2);
    expect(queueStatus.occupied).toBe(2);
    expect(queueStatus.owners).toHaveLength(1);
    expect(queueStatus.staleSlots).toEqual([
      expect.objectContaining({
        slot: deadSlot,
        kind: 'dead-owner',
        pid: deadPid,
        tool: 'turbo',
      }),
    ]);
    // Never leak owner token in status staleSlots.
    expect(
      'token' in (queueStatus.staleSlots[0] as Record<string, unknown>)
    ).toBe(false);

    vi.stubEnv('TTR_RESOURCES_HOME', home);
    const jsonOut: string[] = [];
    const writeSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk) => {
        jsonOut.push(String(chunk));
        return true;
      });
    await runResourcesCommand(['status', '--json']);
    const parsed = JSON.parse(jsonOut.join('')) as {
      occupied: number;
      owners: unknown[];
      staleSlots: { slot: string; kind: string; pid: number | null }[];
      warnings: string[];
    };
    expect(parsed.occupied).toBe(2);
    expect(parsed.owners).toHaveLength(1);
    expect(parsed.staleSlots).toHaveLength(1);
    expect(parsed.warnings.join('\n')).toContain(`PID ${deadPid}`);
    expect(parsed.warnings.join('\n')).toContain(
      'ttr resources reclaim --apply'
    );
    expect(parsed.warnings.join('\n')).toContain('reclaim fence');

    const textOut: string[] = [];
    writeSpy.mockImplementation((chunk) => {
      textOut.push(String(chunk));
      return true;
    });
    await runResourcesCommand(['status']);
    const text = textOut.join('');
    expect(text).toContain('Running (1):');
    expect(text).toContain('Stale slots (1):');
    expect(text).toContain(`PID ${deadPid}`);
    expect(text).toContain('WARNING:');

    // Strictly read-only: dead slot and admission dir are untouched on disk.
    expect(await exists(join(deadSlot, 'owner.json'))).toBe(true);
    expect(await exists(join(home, 'admission', 'reclaim'))).toBe(true);
  });
});
