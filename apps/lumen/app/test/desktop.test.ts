import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkout, instanceRuntime } from '../src/cli-instance';
import { appleScript, type Launch, linuxEntry, windowsArguments } from '../src/desktop/entries';
import { manageDesktop, skipAutoInstall } from '../src/desktop/install';
import { browserCommand, reopen, sessionLink, startArguments } from '../src/desktop/open';
import { windowsStartScript } from '../src/desktop/windows-runtime';
import { tokenPath } from '../src/paths';
import { newSessionToken, writePrivateFile } from '../src/server/token';
import { temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const remove of cleanup.splice(0)) remove();
});

function fixture() {
  const temp = temporaryHome();
  cleanup.push(temp.cleanup);
  const spec = { home: temp.home, repo: checkout, bun: process.execPath, port: 4917, keychainOff: true };
  const directory = join(temp.home, 'Apps');
  const target = join(directory, 'com.tuturuuu.Lumen.desktop');
  const system: Parameters<typeof manageDesktop>[0] = {
    directory, platform: 'linux',
    run: args => args[0] === 'xdg-mime' && existsSync(target) ? 'com.tuturuuu.Lumen.desktop' : '',
    windows: () => { throw new Error('unexpected Windows call'); },
  };
  return { spec, system, target };
}

test('automatic installation skips remote, headless and opted-out sessions', () => {
  expect(skipAutoInstall({ CI: 'true' }, 'win32')).toBe(true);
  expect(skipAutoInstall({ LUMEN_NO_DESKTOP: '1' }, 'darwin')).toBe(true);
  expect(skipAutoInstall({ SSH_CONNECTION: 'remote', DISPLAY: ':0' }, 'linux')).toBe(true);
  expect(skipAutoInstall({}, 'linux')).toBe(true);
  expect(skipAutoInstall({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux')).toBe(false);
});

test.skipIf(process.platform !== 'darwin')('macOS can compile the script without installing or opening the app', () => {
  const { spec } = fixture();
  const file = join(spec.home, 'launcher.scpt');
  const script = appleScript({ ...spec, repo: "/A b/O'Neil & $special" });
  const result = Bun.spawnSync(['/usr/bin/osacompile', '-o', file, '-e', script], { timeout: 10_000 });
  expect(result.success).toBe(true);
  expect(existsSync(file)).toBe(true);
}, 15_000);

test('Linux installs once and removes only the matching entry without touching defaults or data', () => {
  const { system, spec, target } = fixture();
  const calls: string[][] = [];
  const run = system.run;
  system.run = args => { calls.push(args); return run(args); };
  const data = join(spec.home, 'lumen.db');
  writeFileSync(data, 'preserve');
  expect(manageDesktop(system, spec, 'install')).toContain('lumen://open');
  expect(readFileSync(target, 'utf8')).toContain('MimeType=x-scheme-handler/lumen;');
  expect(manageDesktop(system, spec, 'install')).toContain('already installed');
  expect(() => manageDesktop(system, { ...spec, repo: spec.home }, 'remove')).toThrow();
  manageDesktop(system, spec, 'remove');
  expect(existsSync(target)).toBe(false);
  expect(calls.some(args => args[0] === 'xdg-mime' && args[1] === 'default')).toBe(false);
  expect(readFileSync(data, 'utf8')).toBe('preserve');
  expect(manageDesktop(system, spec, 'remove')).toContain('No launcher');
});

for (const handler of ['other.desktop', null]) {
  test('Linux preserves a busy or unknown scheme handler (' + handler + ')', () => {
    const { system, spec, target } = fixture();
    system.run = () => handler;
    expect(manageDesktop(system, spec, 'install')).toContain('unavailable');
    expect(readFileSync(target, 'utf8')).not.toContain('MimeType=');
    writeFileSync(target, 'replacement');
    expect(() => manageDesktop(system, spec, 'remove')).toThrow();
    expect(readFileSync(target, 'utf8')).toBe('replacement');
  });
}

test('an existing app or dangling link is never claimed or removed', () => {
  const { system, spec, target } = fixture();
  mkdirSync(system.directory);
  system.platform = 'darwin';
  const app = join(system.directory, 'Lumen.app');
  mkdirSync(app);
  expect(() => manageDesktop(system, spec, 'install')).toThrow();
  manageDesktop(system, spec, 'remove');
  expect(existsSync(app)).toBe(true);
  if (process.platform !== 'win32') {
    system.platform = 'linux';
    const victim = join(spec.home, 'missing');
    symlinkSync(victim, target);
    expect(() => manageDesktop(system, spec, 'install')).toThrow();
    expect(existsSync(victim)).toBe(false);
  }
});

for (const handler of ['free', 'busy', null]) {
  test('macOS app has an icon and only advertises an available scheme (' + handler + ')', () => {
    const { system, spec } = fixture();
    system.platform = 'darwin';
    const calls: string[][] = [];
    system.run = args => {
      calls.push(args);
      if (args[0] === '/usr/bin/osascript') return handler;
      if (args[0] === '/usr/bin/osacompile') mkdirSync(join(args[2]!, 'Contents/Resources'), { recursive: true });
      return '';
    };
    manageDesktop(system, spec, 'install');
    const app = join(system.directory, 'Lumen.app');
    expect(readFileSync(join(app, 'Contents/Resources/Lumen.icns')).toString('ascii', 0, 4)).toBe('icns');
    expect(calls.some(args => args.includes('CFBundleURLTypes'))).toBe(handler === 'free');
    expect(calls.some(args => args.includes('-f') && args.includes(app))).toBe(true);
    if (handler === 'busy') {
      writeFileSync(join(app, 'extra'), 'foreign');
      expect(() => manageDesktop(system, spec, 'remove')).toThrow();
      expect(existsSync(join(app, 'extra'))).toBe(true);
    } else {
      manageDesktop(system, spec, 'remove');
      expect(existsSync(app)).toBe(false);
    }
  });
}

test('desktop entry quoting preserves metacharacters and never interpolates the incoming location', () => {
  const spec: Launch = {
    repo: '/path with "quotes"/$(uname)/%u', home: "/a'b & c\\d", bun: '/path with spaces/bun', port: 4810, keychainOff: true,
  };
  const entry = linuxEntry(spec, true);
  const exec = entry.split('\n').find(line => line.startsWith('Exec='))!;
  expect(exec).toContain('%%u');
  expect(exec).toContain('\\\\$(uname)');
  expect(exec).toContain('\\\\\\\\d');
  expect(exec).toContain('"start" "--port" "4810" "--desktop"');
  expect(exec.replaceAll('%%', '')).not.toContain('%');
  const script = appleScript(spec);
  expect(script.match(/ignoredLocation/g)).toHaveLength(1);
  const shell = JSON.parse(script.split('do shell script ')[1]!.split('\n')[0]!) as string;
  expect(shell).toContain("'LUMEN_HOME=/a'\\''b & c\\d'");
  expect(shell).toContain("'/path with spaces/bun'");
  expect(shell).not.toContain('ignoredLocation');
});

test('Windows Start Menu and registry share fixed arguments and preserve foreign handlers', () => {
  for (const registered of [true, false]) {
    const { system, spec } = fixture();
    system.platform = 'win32';
    const calls: string[] = [];
    system.windows = (action, _config, target) => {
      calls.push(action);
      if (action === 'shortcut') {
        writeFileSync(target!, 'shortcut');
        writeFileSync(target + '.ico', 'icon');
      }
      return action === 'register' && registered ? 'registered' : '';
    };
    manageDesktop(system, spec, 'install');
    expect(existsSync(join(system.directory, 'Lumen.lnk'))).toBe(true);
    manageDesktop(system, spec, 'remove');
    expect(calls.includes('remove')).toBe(registered);
    expect(existsSync(join(spec.home, 'desktop.ico'))).toBe(false);
  }
});

test('Windows data is kept out of PowerShell syntax and ShellExecute substitutions', () => {
  const repo = "C:\\Users\\O'Neil & %1\\$(echo) Lumen";
  const spec = { home: repo, bun: 'C:\\Program Files\\bun.exe', repo, port: 4747, keychainOff: false };
  const args = windowsArguments(spec);
  expect(args).not.toContain('%');
  const script = Buffer.from(args.split(' ').at(-1)!, 'base64').toString('utf16le');
  expect(script).not.toContain(repo);
  expect(script).not.toContain('$args');
  const config = JSON.parse(Buffer.from(/FromBase64String\('([^']+)'/.exec(script)![1]!, 'base64').toString());
  expect(config.home).toBe(repo);
  expect(config.args).toBe('"' + repo + '\\src\\cli.ts" start --port 4747 --desktop');
  expect(windowsStartScript('"' + spec.bun + '" ' + config.args)).toBe(repo + '\\src\\cli.ts');
  expect(windowsStartScript('bun.exe other.ts "' + repo + '\\src\\cli.ts" start')).toBeUndefined();
  expect(windowsStartScript('bun.exe "C:\\src\\cli.ts" starter')).toBeUndefined();
  expect(browserCommand(repo, 'win32').join(' ')).not.toContain(repo);
});

test('location, fragments and unsolicited options are discarded before parsing', () => {
  const args = ['--port', '4800'];
  expect(startArguments([...args, '--desktop', 'lumen://open?port=1#token=ignored', '--no-open', '--port', '1']))
    .toEqual({ desktop: true, args });
  expect(startArguments(args)).toEqual({ desktop: false, args });
});

test('reopen requires a verified process and a valid private session, and handles a stale PID', () => {
  const { spec: { home } } = fixture();
  const instance = { port: 61321, pid: 1234, open: false, startedAt: new Date().toISOString() };
  const run = { ...instanceRuntime, read: () => instance, alive: () => true, startedAt: () => instance.startedAt, matches: () => true };
  const urls: string[] = [];
  const open = (_home: string, url: string) => { urls.push(url); };
  const token = newSessionToken();
  writePrivateFile(tokenPath(home), token);
  expect(() => reopen(home, true, { ...run, matches: () => false }, open)).toThrow('different process');
  expect(() => reopen(home, false, run, open)).toThrow('already running');
  let stale = false;
  expect(reopen(home, true, { ...run, alive: () => false, remove: () => { stale = true; } }, open)).toBe(false);
  expect(stale).toBe(true);
  expect(urls).toEqual([]);
  expect(reopen(home, true, run, open)).toBe(true);
  expect(urls).toEqual(['http://127.0.0.1:61321/#token=' + token]);
  expect(() => sessionLink(instance.port, '"><script>')).toThrow();
  expect(() => sessionLink(0, token)).toThrow();
});
