import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  acquireReclaimFence,
  budgetFence,
  exclusiveCreateFlags,
  publishBudgetFence,
} from './resources-admission-fence';
import { atomicJson, defaultResourceConfig } from './resources-config';
import { processAlive, processIsZombie } from './resources-process';
import { newOwner, withAdmission } from './resources-slots';

const here = dirname(fileURLToPath(import.meta.url));
const fenceSourcePath = join(here, 'resources-admission-fence.ts');
const homes: string[] = [];

async function tempHome() {
  const home = await realpath(
    await mkdtemp(join(tmpdir(), 'ttr-fence-security-'))
  );
  homes.push(home);
  await atomicJson(join(home, 'config.json'), {
    ...defaultResourceConfig(),
    roots: [home],
    validationLanes: 1,
    maxValidationLanes: 1,
  });
  return home;
}

afterEach(async () => {
  for (const home of homes.splice(0))
    await rm(home, { recursive: true, force: true });
});

describe('resources-admission-fence CodeQL and temp-file invariants', () => {
  it('passes explicit secure modes on every open() call and creates staged files with mkdtemp(0700) + O_CREAT|O_EXCL|O_NOFOLLOW(0600)', async () => {
    const src = await readFile(fenceSourcePath, 'utf8');
    // Match every `open(...)` call in resources-admission-fence.ts.
    const openCalls = [...src.matchAll(/\bopen\s*\(([^;]*?)\)/gsu)];
    expect(openCalls.length).toBeGreaterThanOrEqual(5);
    for (const match of openCalls) {
      const argsText = match[1]!;
      expect(
        /0o[67]00\s*\)?$/u.test(argsText.trim()),
        `open() call missing explicit 0o600/0o700 mode: open(${argsText})`
      ).toBe(true);
    }
    expect(src).toMatch(/\bmkdtemp\s*\(/u);
    expect(src).toMatch(
      /\bopen\s*\(\s*filePath\s*,\s*exclusiveCreateFlags\s*,\s*0o600\s*\)/u
    );
    expect(exclusiveCreateFlags & constants.O_CREAT).toBe(constants.O_CREAT);
    expect(exclusiveCreateFlags & constants.O_EXCL).toBe(constants.O_EXCL);
    expect(exclusiveCreateFlags & constants.O_WRONLY).toBe(constants.O_WRONLY);
    expect(exclusiveCreateFlags & constants.O_NOFOLLOW).toBe(
      constants.O_NOFOLLOW
    );
    expect(src).not.toMatch(/\b(?:statSync|existsSync|accessSync|chmod)\s*\(/u);
  });

  it('stages reclaim fences in a 0700 mkdtemp dir with 0600 files, cleans up staging, and rejects symlinked targets', async () => {
    const home = await tempHome();
    const admission = join(home, 'admission');
    await mkdir(admission, { recursive: true, mode: 0o700 });

    const release = await acquireReclaimFence(admission, false);
    expect(release).toBeDefined();

    // Verify reclaim file mode via a single open+fstat handle (no check-then-use).
    const handle = await open(
      join(admission, 'reclaim'),
      constants.O_RDONLY | constants.O_NOFOLLOW,
      0o600
    );
    try {
      const info = await handle.stat();
      expect(info.isFile()).toBe(true);
      expect(info.mode & 0o777).toBe(0o600);
    } finally {
      await handle.close();
    }

    // No leftover staging directories or temp files in home.
    const homeEntries = await readdir(home);
    expect(homeEntries.filter((n) => n.includes('stage'))).toEqual([]);
    await release!();

    // Symlink at reclaim target must fail closed (readFence uses O_NOFOLLOW -> unknown).
    await symlink(join(home, 'config.json'), join(admission, 'reclaim'));
    expect(await acquireReclaimFence(admission, true)).toBeUndefined();
  });

  it('stages budget fence with mkdtemp(0700) + O_CREAT|O_EXCL|O_NOFOLLOW(0600) and cleans leftover stages', async () => {
    const home = await tempHome();
    const staleStage = await mkdtemp(join(home, 'budget-fence.'));
    await publishBudgetFence(home);

    const handle = await open(
      join(home, 'slots', budgetFence),
      constants.O_RDONLY | constants.O_NOFOLLOW,
      0o600
    );
    try {
      const info = await handle.stat();
      expect(info.isFile()).toBe(true);
      expect(info.mode & 0o777).toBe(0o600);
      expect(await handle.readFile('utf8')).toBe('3\n');
    } finally {
      await handle.close();
    }

    const homeEntries = await readdir(home);
    expect(homeEntries.filter((n) => n.startsWith('budget-fence.'))).toEqual(
      []
    );
    expect(homeEntries).not.toContain(staleStage.split('/').pop());
  });
});

describe('processIsZombie cross-platform and real-kernel coverage', () => {
  it('exercises both Linux /proc/<pid>/stat and Darwin ps branches on every host', () => {
    const linuxZombie =
      '4242 (bun (worker) 1) Z 1 4242 4242 0 -1 4194304 0 0 0 0 0 0 0 0 20 0 1 0 12345 0 0';
    const linuxSleeping =
      '4242 (bun (worker) 1) S 1 4242 4242 0 -1 4194304 0 0 0 0 0 0 0 0 20 0 1 0 12345 0 0';
    const linuxRunning = '4242 (node) R 1 4242 4242';

    expect(
      processIsZombie(4242, {
        platform: 'linux',
        readProcStat: () => linuxZombie,
      })
    ).toBe(true);
    expect(
      processIsZombie(4242, {
        platform: 'linux',
        readProcStat: () => linuxSleeping,
      })
    ).toBe(false);
    expect(
      processIsZombie(4242, {
        platform: 'linux',
        readProcStat: () => linuxRunning,
      })
    ).toBe(false);
    expect(
      processIsZombie(4242, {
        platform: 'linux',
        readProcStat: () => {
          throw new Error('EACCES');
        },
      })
    ).toBe(false);

    expect(
      processIsZombie(4242, { platform: 'darwin', runPs: () => 'Z+\n' })
    ).toBe(true);
    expect(
      processIsZombie(4242, { platform: 'darwin', runPs: () => 'ZN\n' })
    ).toBe(true);
    expect(
      processIsZombie(4242, { platform: 'darwin', runPs: () => 'S+\n' })
    ).toBe(false);
    expect(
      processIsZombie(4242, {
        platform: 'darwin',
        runPs: () => {
          throw new Error('ps failed');
        },
      })
    ).toBe(false);
  });

  it('recovers a reclaim fence owned by a real unreaped kernel zombie process', async () => {
    const home = await tempHome();
    // Fork a child that exits immediately while its parent stays alive without
    // calling waitpid, producing a real kernel zombie on both Linux and macOS.
    const holder = spawn(
      'python3',
      [
        '-c',
        'import os, sys, time; pid = os.fork(); os._exit(0) if pid == 0 else (print(pid, flush=True), time.sleep(30))',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    try {
      const zombiePid = await new Promise<number>((resolvePid, rejectPid) => {
        let buf = '';
        holder.stdout.on('data', (chunk) => {
          buf += String(chunk);
          const line = buf.trim();
          if (/^\d+$/u.test(line)) resolvePid(Number(line));
        });
        holder.once('error', rejectPid);
        holder.once('exit', (code) =>
          rejectPid(new Error(`zombie holder exited early: ${code}`))
        );
      });

      // Wait briefly for the forked child to enter kernel Z state.
      const deadline = Date.now() + 3_000;
      while (!processIsZombie(zombiePid) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(processAlive(zombiePid)).toBe(true);
      expect(processIsZombie(zombiePid)).toBe(true);

      const admission = join(home, 'admission');
      await mkdir(admission, { recursive: true, mode: 0o700 });
      await atomicJson(join(admission, 'owner.json'), {
        ...newOwner('admission'),
        pid: 2147483647,
      });
      const fenceHandle = await open(
        join(admission, 'reclaim'),
        constants.O_CREAT |
          constants.O_EXCL |
          constants.O_WRONLY |
          constants.O_NOFOLLOW,
        0o600
      );
      try {
        await fenceHandle.writeFile(
          JSON.stringify({
            pid: zombiePid,
            processStart: null,
            lockedAt: new Date().toISOString(),
            token: randomUUID(),
          })
        );
      } finally {
        await fenceHandle.close();
      }

      const result = await withAdmission(
        home,
        async () => 'recovered-real-zombie',
        () => false,
        'setup'
      );
      expect(result).toBe('recovered-real-zombie');
    } finally {
      holder.kill('SIGKILL');
    }
  });
});
