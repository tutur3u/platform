import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MacLMStudio, placeExclusive } from '../src/local-ai/mac-lm-studio';
import { temporaryHome } from './helpers';

const clean: (() => void)[] = [];
afterEach(() => { while (clean.length) clean.pop()?.(); });

async function fakeApp(path: string) {
  mkdirSync(join(path, 'Contents/MacOS'), { recursive: true });
  writeFileSync(join(path, 'Contents/Info.plist'), 'fixture');
  writeFileSync(join(path, 'Contents/MacOS/LM Studio'), 'fixture', { mode: 0o755 });
}

function fixture(fail?: string) {
  const { home, cleanup } = temporaryHome();
  clean.push(cleanup);
  const applications = join(home, 'Applications-fixture');
  const target = join(applications, 'LM Studio.app');
  const runtimes = join(home, 'runtimes');
  mkdirSync(applications);
  const calls: string[][] = [];
  const controller = new AbortController();
  const mac = new MacLMStudio(runtimes, home, async (args) => {
    calls.push(args);
    return args[0] === fail ? 1 : 0;
  }, applications, process.platform === 'darwin' ? placeExclusive : async (from, to) => {
    if (existsSync(to)) throw Object.assign(new Error(), { code: 'EEXIST' });
    renameSync(from, to);
  });
  return { home, applications, target, runtimes, calls, mac, controller, signal: controller.signal };
}

test('status is read only and repair preserves legacy copies and reuses the system app', async () => {
  const { home, applications, target, runtimes, calls, mac, signal } = fixture();
  expect(mac.location()).toBe('missing');
  const old = join(runtimes, 'lmstudio-0.1', 'LM Studio.app');
  await fakeApp(old);
  expect(mac.location()).toBe('legacy');
  await fakeApp(join(home, 'Applications', 'LM Studio.app'));
  expect(calls).toEqual([]);
  expect(readdirSync(applications)).toEqual([]);
  await expect(mac.start(signal)).rejects.toMatchObject({ code: 'local_lmstudio_applications' });
  let copies = 0;
  const copy = async (path: string) => { copies++; await fakeApp(path); };
  await mac.install(copy, signal);
  await mac.install(copy, signal);
  expect(copies).toBe(1);
  expect(mac.location()).toBe('system');
  expect(readFileSync(join(old, 'Contents/Info.plist'), 'utf8')).toBe('fixture');
  await mac.start(signal);
  expect(calls.map(([bin]) => bin)).toEqual(['/usr/bin/codesign', '/usr/sbin/spctl', '/usr/bin/codesign', '/usr/sbin/spctl', '/usr/bin/open']);
  expect(calls.at(-1)).toEqual(['/usr/bin/open', '-g', '--env', 'LLAMA_ARG_CACHE_RAM=0', target]);
});

test('user Applications alone needs repair and a dangling system symlink is a conflict', async () => {
  const { home, target, mac, signal } = fixture();
  await fakeApp(join(home, 'Applications', 'LM Studio.app'));
  expect(mac.location()).toBe('legacy');
  symlinkSync(join(home, 'missing'), target, 'dir');
  expect(mac.location()).toBe('conflict');
  await expect(mac.install(fakeApp, signal)).rejects.toMatchObject({ code: 'local_lmstudio_applications' });
});

test('an empty destination appearing during the copy is never replaced', async () => {
  const { target, mac, signal, applications } = fixture();
  await expect(mac.install(async path => {
    await fakeApp(path);
    mkdirSync(target);
  }, signal)).rejects.toMatchObject({ code: 'local_lmstudio_applications' });
  expect(readdirSync(target)).toEqual([]);
  expect(readdirSync(applications)).toEqual(['LM Studio.app']);
});

for (const failure of ['permission', 'cancel', 'partial', '/usr/sbin/spctl', '/usr/bin/codesign']) {
  test(`failed placement leaves no partial app or launch: ${failure}`, async () => {
    const { mac, applications, signal, controller, calls } = fixture(failure);
    await expect(mac.install(async path => {
      if (failure === 'permission') throw Object.assign(new Error(), { code: 'EACCES' });
      if (failure === 'partial') return mkdirSync(path);
      await fakeApp(path);
      if (failure === 'cancel') controller.abort();
    }, signal)).rejects.toThrow();
    expect(readdirSync(applications)).toEqual([]);
    expect(calls.some(args => args[0] === '/usr/bin/open')).toBe(false);
  });
}

test('existing app that fails Gatekeeper is preserved and never opened', async () => {
  const { mac, signal, calls, target } = fixture('/usr/sbin/spctl');
  await fakeApp(target);
  await expect(mac.start(signal)).rejects.toMatchObject({ code: 'local_lmstudio_applications' });
  expect(calls.at(-1)?.[0]).toBe('/usr/sbin/spctl');
  expect(existsSync(target)).toBe(true);
});
