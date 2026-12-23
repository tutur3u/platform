import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runtimeArtifact } from '../src/local-ai/runtime-artifacts';
import { RuntimeSetup } from '../src/local-ai/runtime-install';
import { temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()?.(); });

function executable(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, 'fixture', { mode: 0o755 });
}

const bundled = 'Contents/Resources/app/.webpack/lms';

function app(path: string, withCli: boolean) {
  executable(join(path, 'Contents/MacOS/LM Studio'));
  writeFileSync(join(path, 'Contents/Info.plist'), 'fixture');
  if (withCli) executable(join(path, bundled));
}

function fixture(fault = '') {
  const temp = temporaryHome();
  cleanup.push(temp.cleanup);
  const home = temp.home;
  const applications = join(home, 'Apps');
  mkdirSync(applications);
  const target = join(applications, 'LM Studio.app');
  const fallback = join(home, '.lmstudio/bin/lms');
  const controller = new AbortController();
  const calls: string[][] = [];
  const downloads: string[] = [];
  const setup = new RuntimeSetup(home, {
    home, applications,
    download: async (artifact) => {
      downloads.push(artifact.url);
    },
    run: async (args, signal) => {
      signal.throwIfAborted();
      calls.push(args);
      const [bin, command] = args;
      if (command === 'attach' && fault === 'mount') return 1;
      if (bin === '/usr/bin/ditto') {
        if (fault === 'copy') return 1;
        if (fault === 'permission') throw Object.assign(new Error(), { code: 'EACCES' });
        app(args[2]!, true);
      }
      if (bin === '/usr/bin/codesign' && args.at(-1)?.endsWith('/lms') && fault === 'invalid') return 1;
      if (bin === '/usr/bin/codesign' && args.at(-1)?.endsWith('/lms') && fault === 'replaced') {
        const cli = join(target, bundled);
        renameSync(cli, cli + '.old');
        executable(cli);
      }
      if (bin === '/usr/bin/open' && fault === 'open') return 1;
      if (command === 'server') {
        if (fault === 'cancel') controller.abort();
        if (fault === 'offline') return 1;
      }
      return 0;
    },
  });
  const signal = controller.signal;
  const job = { signal, report: () => {} };
  const servers = () => calls.filter(args => args[1] === 'server');
  return { home, target, applications, fallback, setup, job, calls, downloads, servers, signal };
}

const start = (cli: string, port: string) => [cli, 'server', 'start', '--bind', '127.0.0.1', '--port', port];

describe.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64')('macOS RuntimeSetup with isolated Applications', () => {
  for (const repair of [false, true]) {
    test(`${repair ? 'repair' : 'install'} and repeated Start use the verified bundle and preserve the port`, async () => {
      const f = fixture();
      const cli = join(f.target, bundled);
      if (repair) app(join(f.home, 'runtimes/lmstudio-old/LM Studio.app'), true);
      executable(f.fallback);
      expect(f.setup.describe('lmstudio')).toMatchObject({ macLocation: repair ? 'legacy' : 'missing' });
      expect(f.calls).toEqual([]);
      await f.setup.install('lmstudio', f.job, repair ? '2345' : undefined);
      await f.setup.start('lmstudio', f.signal, '4567');
      await f.setup.start('lmstudio', f.signal);
      expect(f.downloads).toHaveLength(1);
      expect(f.downloads[0]).toEndWith('.dmg');
      expect(f.calls.filter(([bin]) => bin === '/usr/bin/open')).toEqual(Array(3).fill(['/usr/bin/open', '-g', '--env', 'LLAMA_ARG_CACHE_RAM=0', f.target]));
      expect(f.servers()).toEqual([start(cli, repair ? '2345' : '1234'), start(cli, '4567'), start(cli, '1234')]);
      const checks = f.calls.filter(args => args[0] === '/usr/bin/codesign');
      expect(checks.filter(args => args.at(-1) === cli)).toHaveLength(3);
      for (const args of checks) expect(args[4]).toStartWith('=anchor apple generic');
    });
  }

  test('verified standalone user CLI is allowed without a bundled CLI', async () => {
    const f = fixture();
    app(f.target, false);
    executable(f.fallback);
    await f.setup.start('lmstudio', f.signal, '7654');
    expect(f.servers()).toEqual([start(f.fallback, '7654')]);
  });

  test('missing CLI or stale symlink leaves readiness to the route probe', async () => {
    const f = fixture();
    app(f.target, false);
    await f.setup.start('lmstudio', f.signal);
    const old = join(f.home, 'Applications/LM Studio.app', bundled);
    executable(old);
    mkdirSync(dirname(f.fallback), { recursive: true });
    symlinkSync(old, f.fallback);
    await f.setup.start('lmstudio', f.signal);
    expect(f.servers()).toEqual([]);
  });

  for (const fault of ['invalid', 'replaced', 'open', 'offline', 'cancel']) {
    test(`CLI and application failures are bounded: ${fault}`, async () => {
      const f = fixture(fault);
      app(f.target, true);
      const result = f.setup.start('lmstudio', f.signal);
      if (fault === 'cancel') await expect(result).rejects.toThrow();
      else if (fault === 'open') await expect(result).rejects.toMatchObject({ code: 'local_start_failed' });
      else await result;
      expect(f.servers()).toHaveLength(fault === 'offline' ? 3 : fault === 'cancel' ? 1 : 0);
    });
  }

  for (const fault of ['mount', 'copy', 'permission']) {
    test(`installation distinguishes ${fault} failure without publishing an app`, async () => {
      const f = fixture(fault);
      await expect(f.setup.install('lmstudio', f.job)).rejects.toMatchObject({
        code: fault === 'permission' ? 'local_lmstudio_applications' : 'local_install_failed',
      });
      expect(readdirSync(f.applications)).toEqual([]);
      expect(f.servers()).toEqual([]);
    });
  }
});

describe.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64')('Ollama on macOS', () => {
  function planted(withApp: boolean) {
    const f = fixture();
    const target = join(f.home, 'runtimes', `ollama-${runtimeArtifact('ollama')!.version}`);
    const mark = join(f.home, 'ran');
    executable(join(target, 'bin/ollama'));
    writeFileSync(join(target, 'bin/ollama'), `#!/bin/sh\ntouch '${mark}'\nsleep 2\n`);
    if (withApp) mkdirSync(join(target, 'Ollama.app'));
    return { ...f, target, mark };
  }

  test.skipIf(Bun.which('ollama') !== null)('a program in the data folder is neither started nor counted as installed', async () => {
    const f = planted(false);
    expect(f.setup.describe('ollama').installed).toBe(false);
    expect(f.setup.canOpen('ollama')).toBe(false);
    await expect(f.setup.start('ollama', f.signal)).rejects.toMatchObject({ code: 'local_runtime_missing' });
    expect(existsSync(f.mark)).toBe(false);
    expect(f.calls).toEqual([]);
  });

  test.skipIf(Bun.which('ollama') !== null)('the downloaded app is opened by the system, whatever lies next to it', async () => {
    const f = planted(true);
    expect(f.setup.canOpen('ollama')).toBe(true);
    await f.setup.start('ollama', f.signal);
    expect(existsSync(f.mark)).toBe(false);
    expect(f.calls).toEqual([['/usr/bin/open', '-g', join(f.target, 'Ollama.app')]]);
  });
});
