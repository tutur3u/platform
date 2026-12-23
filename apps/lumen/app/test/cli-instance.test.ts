import { expect, test } from 'bun:test';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { checkout, cliEntry, findInstance, type Instance, instanceRuntime, readInstance } from '../src/cli-instance';
import { upgradeRuntime } from '../src/cli-upgrade-runtime';
import { temporaryHome } from './helpers';

test('start publishes a private PID record and upgrade restarts the real process on its assigned port', async () => {
  const { home, cleanup } = temporaryHome();
  const env = { ...process.env, LUMEN_HOME: home, LUMEN_KEYCHAIN: 'off' };
  const initial = Bun.spawn([process.execPath, cliEntry, 'start', '--port', '0', '--no-open'], {
    cwd: checkout,
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const run = upgradeRuntime(home, env);
  let replacement: Instance | null = null;
  try {
    const deadline = performance.now() + 60_000; // Starting from source builds the pages first, which takes long on a busy computer.
    let record = readInstance(home);
    while (!record && initial.exitCode === null && performance.now() < deadline) {
      await Bun.sleep(30);
      record = readInstance(home);
    }
    if (!record) throw new Error('Lumen did not publish its PID file');
    expect(record.pid).toBe(initial.pid);
    expect(record.port).toBeGreaterThan(0);
    expect(record.open).toBe(false);
    expect(statSync(join(home, 'lumen.pid')).mode & 0o777).toBe(0o600);
    expect(findInstance(home, checkout, instanceRuntime)).toEqual(record);

    await run.lock('data', async () => {
      await run.stop(record);
      expect(await initial.exited).toBe(0);
      expect(readInstance(home)).toBeNull();
      const concurrent = Bun.spawnSync([process.execPath, cliEntry, 'collections'], { cwd: checkout, env });
      expect(concurrent.exitCode).toBe(1);
      expect(concurrent.stderr.toString()).toContain('Lumen is starting or upgrading');
      await run.restart(record);
      replacement = run.findInstance();
      expect(replacement?.pid).not.toBe(initial.pid);
      expect(replacement?.port).toBe(record.port);
      expect(replacement?.open).toBe(false);
    });
  } finally {
    if (replacement) await run.stop(replacement);
    if (initial.exitCode === null) initial.kill();
    await initial.exited;
    cleanup();
  }
}, 120_000);
