import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { checkout } from '../src/cli-instance';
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
    './policy.cjs': { switched: () => false }, './memory.cjs': {}, './microphone.cjs': {}, './release.cjs': {}, './leave.cjs': {}, './window.cjs': {},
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
    './policy.cjs': { switched: () => { steps.push('switched'); return false; } }, './memory.cjs': {}, './microphone.cjs': {}, './release.cjs': {}, './leave.cjs': {}, './window.cjs': {},
  };
  const source = readFileSync(join(checkout, 'desktop/main.cjs'), 'utf8');
  vm.runInNewContext(`(function (require, __dirname) {${source}\n})`, { console: { error() {} }, process: { platform, argv: ['Lumen'], umask() {}, on() {} }, Error, setTimeout })((name: string) => modules[name], '/invented');
  // All of it has happened in the first turn, before the app could be ready.
  expect(told).toEqual([...expected]);
  expect(steps.slice(0, expected.length ? 3 : 2)).toEqual(expected.length ? ['switched', 'told', 'name'] : ['switched', 'name']);
  await until(() => exits.length, 2_000);
});
