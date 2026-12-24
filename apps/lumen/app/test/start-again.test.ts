import { expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { checkout, readInstance, withUpgradeLock } from '../src/cli-instance';
import { memoryKeychain, temporaryHome } from './helpers';
import { cli, end, START, until } from './start-helpers';

const unix = test.skipIf(process.platform === 'win32');

unix('quitting while Lumen starts does not block every later start', async () => {
  const { home, cleanup } = temporaryHome();
  try {
    const first = cli(home);
    const lock = join(home, 'lumen.instance.lock');
    expect(await until(() => existsSync(lock), START)).toBe(true);
    // What src/desktop/guardian.ts sends when the person quits.
    first.kill('SIGTERM');
    await first.exited;
    const second = cli(home);
    try {
      const started = await until(() => { try { return second.exitCode !== null || readInstance(home)?.pid === second.pid; } catch { return false; } }, START)
        && second.exitCode === null;
      expect(started).toBe(true);
    } finally { await end(second); }
  } finally { cleanup(); }
}, 3 * START);

unix('a process number that now belongs to the system does not block the start', async () => {
  const { home, cleanup } = temporaryHome();
  try {
    const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
    app.close();
    const system = Bun.spawnSync(['ps', '-axo', 'pid=,uid=']).stdout.toString().split('\n').map((line) => line.trim().split(/\s+/).map(Number))
      .find(([pid, uid]) => pid! > 1 && uid === 0)![0]!;
    // What a power cut leaves behind: the file of the last run, whose number the system has given to its own process since.
    writeFileSync(join(home, 'lumen.pid'), JSON.stringify({ pid: system, port: 50_123, open: false, startedAt: '2026-12-01T00:00:00.000Z' }), { mode: 0o600 });
    const child = cli(home);
    try {
      const started = await until(() => { try { return child.exitCode !== null || readInstance(home)?.pid === child.pid; } catch { return false; } }, START)
        && child.exitCode === null;
      expect(started).toBe(true);
    } finally { await end(child); }
  } finally { cleanup(); }
}, 2 * START);

unix('stopping an update does not block every later update', async () => {
  const { home, cleanup } = temporaryHome();
  try {
    const executable = join(home, 'lumen');
    writeFileSync(executable, 'installed');
    const run = (hang: boolean) => Bun.spawn([process.execPath, '-e', `
      import { updateFromRelease } from './src/binary-update.ts';
      const request = async (url) => String(url).endsWith('VERSION') ? new Response('0.0.2\\n')
        : ${hang} ? new Promise(() => setInterval(() => {}, 1000)) : new Response('none\\n');
      await updateFromRelease('0.0.1', [], { executable: ${JSON.stringify(executable)}, platform: 'linux', arch: 'arm64', request })
        .catch((error) => console.log(error.code));
    `], { cwd: checkout, stdio: ['ignore', 'pipe', 'inherit'] });
    const first = run(true);
    expect(await until(() => existsSync(`${executable}.update.lock`), 20_000)).toBe(true);
    first.kill('SIGINT');
    await first.exited;
    const second = run(false);
    const said = (await new Response(second.stdout).text()).trim();
    // The stand-in release is not valid. Reaching that check is enough: it comes after the lock.
    expect(said).toBe('update_release');
  } finally { cleanup(); }
}, 60_000);

unix('only a lock that protects nothing any more is cleared', async () => {
  const { home, cleanup } = temporaryHome();
  const lock = join(home, 'test.lock');
  const other = Bun.spawn(['sleep', '60']);
  const gone = Bun.spawnSync(['true']).pid;
  const now = Date.now();
  const lastBoot = now - uptime() * 1_000 - 3_600_000;
  // Some time ago, and still after the computer was started: a computer that builds releases is often on for minutes only.
  const earlier = now - Math.min(3_600_000, uptime() * 500);
  const plant = (holder: object | string) => writeFileSync(lock, typeof holder === 'string' ? holder : JSON.stringify({ nonce: 'planted', ...holder }));
  try {
    for (const holder of [
      { pid: other.pid, at: now, alone: true },
      { pid: other.pid, at: earlier, alone: true },
      { pid: process.pid, at: now, alone: true },
      // An older Lumen, or an upgrade: a copy it started may still be opening the data.
      { pid: gone, at: now },
      { pid: gone },
      'half a rec',
    ]) {
      plant(holder);
      const before = readFileSync(lock, 'utf8');
      await expect(withUpgradeLock(lock, async () => 'ran')).rejects.toMatchObject({ code: 'upgrade_busy' });
      expect(readFileSync(lock, 'utf8')).toBe(before);
    }
    for (const holder of [
      { pid: gone, at: now, alone: true },
      { pid: gone, at: lastBoot },
      { pid: other.pid, at: lastBoot },
      { pid: process.pid, at: lastBoot },
    ]) {
      plant(holder);
      expect(await withUpgradeLock(lock, async () => 'ran')).toBe('ran');
      expect(existsSync(lock)).toBe(false);
    }
  } finally {
    other.kill();
    await other.exited;
    cleanup();
  }
}, 60_000);

unix('of many starts that find the same left lock, one at a time goes on', async () => {
  const { home, cleanup } = temporaryHome();
  const lock = join(home, 'test.lock');
  const said = join(home, 'said');
  try {
    const gone = Bun.spawnSync(['true']).pid;
    const runs = Array.from({ length: 8 }, () => Bun.spawn([process.execPath, '-e', `
      import { withUpgradeLock } from './src/cli-instance.ts';
      import { appendFileSync } from 'node:fs';
      const say = (what) => appendFileSync(${JSON.stringify(said)}, what + '\\n');
      // Some die without letting go, as a start that is ended does.
      for (let i = 0; i < 40; i++) {
        await withUpgradeLock(${JSON.stringify(lock)}, async () => { say('in'); await Bun.sleep(2); say('out'); if (i === 30) process.kill(process.pid, 'SIGKILL'); }, true).catch(() => {});
        await Bun.sleep(1);
      }
    `], { cwd: checkout, stdio: ['ignore', 'ignore', 'inherit'] }));
    writeFileSync(lock, JSON.stringify({ pid: gone, at: Date.now(), nonce: 'planted', alone: true }));
    await Promise.all(runs.map((run) => run.exited));
    const turns = readFileSync(said, 'utf8').trim().split('\n');
    expect(turns.length).toBeGreaterThan(20);
    expect(turns.findIndex((what, index) => what !== (index % 2 ? 'out' : 'in'))).toBe(-1);
  } finally { cleanup(); }
}, 60_000);
