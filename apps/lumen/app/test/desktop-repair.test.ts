import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkout } from '../src/cli-instance';
import { windowsArguments } from '../src/desktop/entries';
import { desktopStatus, manageDesktop, type System } from '../src/desktop/install';
import { digest, encodeReceipt, replaceFiles } from '../src/desktop/receipt';
import { temporaryHome } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function fixture(platform: System['platform'] = 'linux') {
  const { home, cleanup } = temporaryHome();
  cleanups.push(cleanup);
  const directory = join(home, 'Apps');
  const spec = { home, repo: checkout, bun: process.execPath, port: 4848, keychainOff: false };
  const name = { linux: 'com.tuturuuu.Lumen.desktop', darwin: 'Lumen.app', win32: 'Lumen.lnk' }[platform];
  const target = join(directory, name);
  const record = join(home, 'desktop-' + platform + '.json');
  const icon = join(home, 'desktop.ico');
  const system: System = {
    platform, directory,
    run(args) {
      if (args[0] === 'xdg-mime') return existsSync(target) ? name : '';
      if (args[0] === '/usr/bin/osascript') return existsSync(target) ? target : 'free';
      if (args[0] === '/usr/bin/osacompile') {
        mkdirSync(join(args[2]!, 'Contents/Resources'), { recursive: true });
        writeFileSync(join(args[2]!, 'Contents/main'), args.at(-1)!);
      }
      return '';
    },
    windows(action, config, staged) {
      if (action === 'shortcut') {
        writeFileSync(staged!, JSON.stringify(config));
        writeFileSync(staged + '.ico', 'logo');
      }
      if (action === 'register') return 'registered';
      if (action === 'status') return 'owned';
      return '';
    },
  };
  return {
    system, spec, target, record, icon,
    status: () => desktopStatus(system, spec),
    repair: () => manageDesktop(system, spec, 'repair'),
  };
}

for (const platform of ['linux', 'darwin', 'win32'] as const) {
  test(platform + ' repairs a lost launcher and a verified stale configuration', () => {
    const { repair, status, spec, target, record } = fixture(platform);
    expect(status()).toBe('missing');
    repair();
    expect(status()).toBe('ready');
    rmSync(target, { recursive: true });
    expect(status()).toBe('repair');
    repair();
    expect(status()).toBe('ready');
    const hash = digest(target);
    spec.port = 0;
    spec.keychainOff = true;
    expect(status()).toBe('repair');
    repair();
    expect(status()).toBe('ready');
    expect(digest(target)).not.toBe(hash);
    expect(JSON.parse(readFileSync(record, 'utf8')).spec).toEqual(spec);
  });
}

test('Windows can repair either missing part and leaves a modified icon alone', () => {
  const { repair, status, target, icon, record } = fixture('win32');
  repair();
  const original = readFileSync(target);
  rmSync(icon);
  expect(status()).toBe('repair');
  repair();
  expect(readFileSync(target)).toEqual(original);
  expect(readFileSync(icon, 'utf8')).toBe('logo');
  const saved = readFileSync(record);
  rmSync(target);
  writeFileSync(icon, 'custom logo');
  expect(status()).toBe('conflict');
  expect(repair).toThrow('desktop_conflict');
  expect(existsSync(target)).toBe(false);
  expect(readFileSync(record)).toEqual(saved);
  expect(readFileSync(icon, 'utf8')).toBe('custom logo');
});

test('a declined association does not erase a usable Windows shortcut or its receipt', () => {
  const { system, target, record, status, repair } = fixture('win32');
  const native = system.windows;
  system.windows = (action, ...args) => action === 'register' || action === 'status' ? '' : native(action, ...args);
  repair();
  expect(status()).toBe('approval');
  expect(existsSync(target)).toBe(true);
  expect(JSON.parse(readFileSync(record, 'utf8')).registered).toBe(false);
  let registered = false;
  system.windows = (action, ...args) => {
    if (action === 'status' && !registered) return 'free';
    if (action === 'register') registered = true;
    return native(action, ...args);
  };
  expect(status()).toBe('links');
  repair();
  expect(status()).toBe('ready');
});

function pendingWindowsUpdate() {
  const setup = fixture('win32');
  const { system, spec, repair } = setup;
  const native = system.windows;
  const registry = { command: '', fail: false };
  system.windows = (action, config, staged, previous) => {
    const command = windowsArguments(config);
    if (action === 'status') return !registry.command ? 'free' : registry.command === command ? 'owned' : '';
    if (action === 'register') {
      if (registry.fail) throw new Error('Registration failed');
      if (registry.command && (!previous || registry.command !== windowsArguments(previous))) return '';
      registry.command = command;
      return 'registered';
    }
    if (action === 'remove') {
      if (registry.command === command) registry.command = '';
      return '';
    }
    return native(action, config, staged, previous);
  };
  spec.port = 4747;
  repair();
  const original = { ...spec };
  registry.fail = true;
  spec.port = 4800;
  expect(repair()).toContain('unavailable');
  registry.fail = false;
  return { ...setup, original, registry, remove: () => manageDesktop(system, spec, 'remove') };
}

for (const action of ['repair', 'install'] as const) {
  test('Windows ' + action + ' retries an update against the last registered command', () => {
    const { registry, original, spec, system, target, record, status, remove } = pendingWindowsUpdate();
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual(spec);
    expect(registry.command).toBe(windowsArguments(original));
    expect(status()).toBe('links');
    expect(manageDesktop(system, spec, action)).toContain('lumen://open');
    expect(status()).toBe('ready');
    expect(registry.command).toBe(windowsArguments(spec));
    expect(JSON.parse(readFileSync(record, 'utf8')).previousRegistration).toBeUndefined();
    remove();
    expect(registry.command).toBe('');
  });
}

test('Windows removal still owns the original command after repeated failed updates', () => {
  const { registry, original, spec, repair, remove, status } = pendingWindowsUpdate();
  registry.fail = true;
  spec.keychainOff = true;
  repair();
  expect(registry.command).toBe(windowsArguments(original));
  expect(status()).toBe('links');
  remove();
  expect(registry.command).toBe('');
  expect(status()).toBe('missing');
});

test('a pending Windows update never claims or removes a replacement handler', () => {
  const { registry, spec, status, repair, remove } = pendingWindowsUpdate();
  registry.command = 'another app';
  expect(status()).toBe('approval');
  spec.port++;
  expect(repair()).toContain('unavailable');
  expect(status()).toBe('approval');
  remove();
  expect(registry.command).toBe('another app');
});

test('Windows refuses altered, unchecked or unrelated prior registrations', () => {
  const { registry, original, record, status, repair, remove } = pendingWindowsUpdate();
  const { checksum, ...saved } = JSON.parse(readFileSync(record, 'utf8'));
  for (const value of [
    JSON.stringify({ ...saved, previousRegistration: { ...original, port: 42 }, checksum }),
    JSON.stringify(saved),
    encodeReceipt({ ...saved, previousRegistration: { ...original, repo: original.home } }),
    encodeReceipt({ ...saved, registered: true }),
  ]) {
    writeFileSync(record, value);
    expect(status()).toBe('conflict');
    expect(repair).toThrow('desktop_conflict');
    expect(remove).toThrow('desktop_conflict');
    expect(registry.command).toBe(windowsArguments(original));
  }
});

test('failed macOS signing leaves the old app and receipt usable', () => {
  const { system, spec, target, record, repair, status } = fixture('darwin');
  repair();
  const original = digest(target), saved = readFileSync(record);
  const native = system.run;
  system.run = args => args[0] === '/usr/bin/codesign' ? null : native(args);
  spec.port++;
  expect(repair).toThrow();
  expect(digest(target)).toBe(original);
  expect(readFileSync(record)).toEqual(saved);
  spec.port--;
  expect(status()).toBe('ready');
});

test('repair rechecks ownership after slow native tools return', () => {
  const { system, spec, target, record, repair, status } = fixture('win32');
  repair();
  const saved = readFileSync(record);
  spec.port++;
  const native = system.windows;
  system.windows = (action, ...args) => {
    if (action === 'shortcut') writeFileSync(target, 'replacement during setup');
    return native(action, ...args);
  };
  expect(repair).toThrow('desktop_conflict');
  expect(status()).toBe('conflict');
  expect(readFileSync(target, 'utf8')).toBe('replacement during setup');
  expect(readFileSync(record)).toEqual(saved);
});

test('a late receipt collision rolls back the changed launcher and keeps the foreign receipt', () => {
  const { spec, target, record, repair, status } = fixture();
  repair();
  const original = readFileSync(target);
  const candidate = join(spec.home, 'candidate');
  const next = join(spec.home, 'next');
  writeFileSync(candidate, 'next launcher');
  writeFileSync(next, 'next receipt');
  const previous = digest(record);
  writeFileSync(record, 'unrelated file');
  expect(() => replaceFiles([
    { path: target, previous: digest(target), staged: candidate },
    { path: record, previous, staged: next },
  ])).toThrow('desktop_conflict');
  expect(readFileSync(target)).toEqual(original);
  expect(readFileSync(record, 'utf8')).toBe('unrelated file');
  expect(status()).toBe('conflict');
});

test('legacy compact receipts remain repairable, edited and malformed receipts fail closed', () => {
  const { target, record, repair, status } = fixture();
  repair();
  const old = JSON.parse(readFileSync(record, 'utf8'));
  delete old.checksum;
  writeFileSync(record, JSON.stringify(old));
  expect(status()).toBe('ready');
  rmSync(target);
  repair();
  const saved = JSON.parse(readFileSync(record, 'utf8'));
  const original = digest(target);
  for (const value of ['null', '{}', '{', JSON.stringify({ ...saved, registered: !saved.registered }),
    JSON.stringify({ ...saved, spec: { ...saved.spec, port: 42 } }), JSON.stringify({ ...old, hash: null })]) {
    writeFileSync(record, value);
    expect(status()).toBe('conflict');
    expect(repair).toThrow('desktop_conflict');
    expect(readFileSync(record, 'utf8')).toBe(value);
    expect(digest(target)).toBe(original);
  }
  rmSync(record);
  expect(status()).toBe('conflict');
  expect(repair).toThrow('desktop_conflict');
  expect(digest(target)).toBe(original);
});

test.skipIf(process.platform === 'win32')('a linked record cannot authorize repair', () => {
  const { spec, target, record, repair, status } = fixture();
  repair();
  const other = join(spec.home, 'other.json');
  writeFileSync(other, readFileSync(record));
  rmSync(record);
  rmSync(target);
  symlinkSync(other, record);
  expect(status()).toBe('conflict');
  expect(repair).toThrow('desktop_conflict');
  expect(existsSync(target)).toBe(false);
  expect(readFileSync(record)).toEqual(readFileSync(other));
});
