import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { checkout } from '../src/cli-instance';
import { DATABASE_MISSING_EXIT, missingWords } from '../src/db/missing';
import { LumenError } from '../src/errors';
import { until } from './start-helpers';

test.each([true, false])('the desktop app says why it could not start (log can be written: %p)', async (writable) => {
  const shown: { message: string }[] = [];
  const exits: number[] = [];
  const written: string[] = [];
  const events = new Map<string, unknown>();
  const app = {
    isPackaged: true, commandLine: { appendSwitch() {} }, setName() {}, setPath() {}, getPath: () => '/invented', getLocale: () => 'en',
    requestSingleInstanceLock: () => true, on: (name: string, run: unknown) => events.set(name, run), whenReady: async () => {}, exit: (code: number) => exits.push(code), quit() {},
  };
  const modules: Record<string, unknown> = {
    electron: { app, Menu: { setApplicationMenu() {} }, dialog: { showMessageBox: async (options: { message: string }) => { shown.push(options); } } },
    'node:path': { join },
    'node:fs': { appendFileSync: (_path: string, text: string) => { if (!writable) throw new Error('No space left'); written.push(text); } },
    './service.cjs': { privateDir: (path: string) => path, stablePort: async () => { throw new Error('No space left at /invented/Lumen/port'); }, launch() {} },
    './policy.cjs': { switched: () => false }, './memory.cjs': {}, './microphone.cjs': {}, './release.cjs': {}, './leave.cjs': {}, './window.cjs': {}, './downloads.cjs': {},
  };
  const source = readFileSync(join(checkout, 'desktop/main.cjs'), 'utf8');
  // Node gives a module these names and no others, so a missing require shows up here as it does in the app.
  vm.runInNewContext(`(function (require, __dirname) {${source}\n})`, { console: { error() {} }, process: { argv: ['Lumen'], umask() {}, on() {} }, Error, setTimeout })((name: string) => {
    if (!(name in modules)) throw new Error(`Not expected: ${name}`);
    return modules[name];
  }, '/invented');
  await until(() => exits.length, 2_000);
  expect(exits).toEqual([1]);
  expect({ messages: shown.map((item) => item.message), lines: written.length }).toEqual({ messages: ['Lumen could not start'], lines: writable ? 1 : 0 });
  if (writable) { expect(written[0]).toContain('~/Lumen/port'); expect(written[0]).not.toContain('/invented'); }
});

test.each([['darwin', [{ ApplePersistenceIgnoreState: true }]], ['linux', []], ['win32', []]] as const)('on %s macOS is told not to ask about reopening windows before anything waits', async (platform, expected) => {
  const steps: string[] = [];
  const told: unknown[] = [];
  const exits: number[] = [];
  const app = {
    isPackaged: true, commandLine: { appendSwitch() {} }, setName: () => steps.push('name'), setPath() {}, getPath: () => '/invented', getLocale: () => 'en',
    requestSingleInstanceLock: () => { steps.push('lock'); return true; }, on() {}, whenReady: async () => { steps.push('ready'); }, exit: (code: number) => exits.push(code), quit() {},
  };
  const modules: Record<string, unknown> = {
    electron: { app, Menu: { setApplicationMenu() {} }, dialog: { showMessageBox: async () => {} }, systemPreferences: { registerDefaults: (values: unknown) => { steps.push('told'); told.push(values); } } },
    'node:path': { join }, 'node:fs': { appendFileSync() {} },
    './service.cjs': { privateDir: (path: string) => path, stablePort: async () => { throw new Error('Stops here'); }, launch() {} },
    './policy.cjs': { switched: () => { steps.push('switched'); return false; } }, './memory.cjs': {}, './microphone.cjs': {}, './release.cjs': {}, './leave.cjs': {}, './window.cjs': {}, './downloads.cjs': {},
  };
  const source = readFileSync(join(checkout, 'desktop/main.cjs'), 'utf8');
  vm.runInNewContext(`(function (require, __dirname) {${source}\n})`, { console: { error() {} }, process: { platform, argv: ['Lumen'], umask() {}, on() {} }, Error, setTimeout })((name: string) => modules[name], '/invented');
  // All of it has happened in the first turn, before the app could be ready.
  expect(told).toEqual([...expected]);
  expect(steps.slice(0, expected.length ? 3 : 2)).toEqual(expected.length ? ['switched', 'told', 'name'] : ['switched', 'name']);
  await until(() => exits.length, 2_000);
});

/** The start of the app with an engine that ends at once with this number. */
async function ends(code: number, language: string) {
  const shown: { message: string; detail: string }[] = [];
  const exits: number[] = [];
  const app = {
    isPackaged: true, commandLine: { appendSwitch() {} }, setName() {}, setPath() {}, getPath: () => '/invented', getLocale: () => language,
    requestSingleInstanceLock: () => true, on() {}, whenReady: async () => {}, exit: (status: number) => exits.push(status), quit() {},
  };
  const screen = { getPrimaryDisplay: () => ({ id: 1, workArea: {} }), getAllDisplays: () => [] };
  const session = { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, on() {}, webRequest: { onBeforeRequest() {} } };
  class BrowserWindow { webContents = { on() {}, setWindowOpenHandler() {} }; on() {} once() {} isDestroyed() { return true; } destroy() {} }
  const modules: Record<string, unknown> = {
    electron: { app, BrowserWindow, screen, session: { fromPartition: () => session }, ipcMain: { handle() {} }, powerMonitor: { on() {} }, Menu: { setApplicationMenu() {} }, dialog: { showMessageBox: async (words: (typeof shown)[number]) => { shown.push(words); } } },
    'node:path': { join }, 'node:fs': { appendFileSync() {} },
    // The first sign of trouble comes before the number.
    './service.cjs': { privateDir: (path: string) => path, stablePort: async () => 1, launch: () => ({ closed: Bun.sleep(50).then(() => code), ready: Promise.reject(new Error('No service')), stop: async () => code }) },
    './policy.cjs': { switched: () => false }, './memory.cjs': {}, './microphone.cjs': { guard: () => ({}) }, './release.cjs': { install: () => ({ quit() {} }) }, './leave.cjs': {}, './window.cjs': { windowState: () => ({ bounds: () => ({}), watch() {}, save() {}, show() {} }) }, './downloads.cjs': { keepDownloads: () => ({}) },
  };
  vm.runInNewContext(`(function (require, __dirname) {${readFileSync(join(checkout, 'desktop/main.cjs'), 'utf8')}\n})`, { console: { error() {} }, process: { argv: ['Lumen'], umask() {}, on() {} }, Error, setTimeout })((name: string) => modules[name], '/invented');
  await until(() => exits.length, 2_000);
  expect(shown.length).toBe(1);
  return shown[0]!;
}

test('a lost database is named in the window, with the very words of the engine and not with "Open Lumen again"', async () => {
  const path = '/invented/Lumen/data/lumen.db';
  const said: string[] = [];
  for (const language of ['en', 'vi']) {
    const { message, detail } = await ends(DATABASE_MISSING_EXIT, language);
    said.push(`${message}: ${detail.replace('\n\n', '\n')}`);
  }
  expect(said.join('\n')).toBe(missingWords(new LumenError('database_missing', 409, path))!);
  // Any other end keeps its own words.
  expect(await ends(1, 'en')).toMatchObject({ message: 'Lumen could not start', detail: expect.stringContaining('Open Lumen again') });
});

test.each([[74, 74], [1, 1], [3, 1]])('the guardian passes on only the number for a lost database (%p as %p)', async (engine, expected) => {
  const home = mkdtempSync(join(tmpdir(), 'guardian-'));
  try {
    const program = join(home, 'engine');
    writeFileSync(program, `#!/bin/sh\nexit ${engine}\n`, { mode: 0o700 });
    const guardian = Bun.spawn([process.execPath, '-e', `import { guardService } from ${JSON.stringify(join(checkout, 'src/desktop/guardian.ts'))}; process.execPath = ${JSON.stringify(program)}; guardService(['0', 'off']);`], { stdin: 'pipe', stdout: 'ignore', stderr: 'inherit', env: { HOME: home, LUMEN_HOME: home, TMPDIR: home, PATH: '/usr/bin:/bin' } });
    expect(await guardian.exited).toBe(expected);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
