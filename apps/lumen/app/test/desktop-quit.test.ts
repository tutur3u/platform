import { expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import vm from 'node:vm';
import { checkout } from '../src/cli-instance';
import { until } from './start-helpers';

const { exported } = createRequire(import.meta.url)('../desktop/policy.cjs');

/** The installed app's main.cjs with nothing real around it. `did` is what happened, in order. */
async function start(updates: Record<string, unknown> = {}, mayLeave: (win: unknown, dialog: unknown, vi: boolean, how: { update: boolean; off: boolean }) => Promise<boolean> = async () => true, argv = ['Lumen'], downloads: { leave: (most: number) => Promise<unknown> | undefined; clear: () => void; take?: (event: unknown, item: unknown) => void } = { leave: () => undefined, clear() {} }) {
  const did: string[] = [];
  const say = (what: string) => () => { did.push(what); };
  const told: { message: string; detail: string }[] = [];
  const signals = new EventEmitter();
  let given: { told?: (url: string, state: string) => void } = {};
  const power = new EventEmitter();
  let locks = 0;
  const app = Object.assign(new EventEmitter(), {
    isPackaged: true, name: 'Lumen', commandLine: { appendSwitch() {} }, setName() {}, setPath() {}, getPath: () => '/invented', getLocale: () => 'en', isHidden: () => false,
    requestSingleInstanceLock: () => { locks += 1; return true; }, whenReady: async () => {}, exit: say('exit'), quit() {}, relaunch: say('relaunch'), setActivationPolicy: (policy: string) => { did.push(policy); },
  });
  const contents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} });
  let win!: BrowserWindow;
  const opened = (window: BrowserWindow) => { win = window; };
  class BrowserWindow extends EventEmitter {
    constructor() { super(); opened(this); }
    webContents = contents;
    gone = false;
    loadURL = async () => {};
    isDestroyed = () => this.gone;
    destroy() { this.gone = true; did.push('window gone'); this.emit('closed'); }
  }
  const session = Object.assign(new EventEmitter(), { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, webRequest: { onBeforeRequest() {} } });
  const place = { bounds: () => ({}), watch() {}, show: say('show'), save() {}, forward: say('forward'), activate: say('activate') };
  const modules: Record<string, unknown> = {
    electron: { app, BrowserWindow, powerMonitor: power, Menu: { setApplicationMenu() {} }, dialog: { showMessageBox: async (words: (typeof told)[number]) => { told.push(words); } }, shell: {}, session: { fromPartition: () => session }, ipcMain: { handle() {} }, screen: { getPrimaryDisplay: () => ({ id: 1, workArea: {} }), getAllDisplays: () => [] } },
    'node:path': { join }, 'node:fs': {},
    './service.cjs': { privateDir: (path: string) => path, stablePort: async () => 1, launch: () => ({ closed: new Promise(() => {}), ready: Promise.resolve({ origin: 'http://127.0.0.1:1', url: 'http://127.0.0.1:1/' }), stop: async () => { did.push('engine stopped'); return 0; } }) },
    './policy.cjs': { exported, switched: (args: string[]) => args.slice(1).some((arg) => arg.startsWith('-')) }, './memory.cjs': {}, './microphone.cjs': { guard: () => ({}) }, './leave.cjs': { mayLeave, hurry: say('questions closed'), askOnLeave() {} }, './window.cjs': { windowState: () => place }, './downloads.cjs': { keepDownloads: (how: typeof given) => { given = how; return downloads; } },
    './release.cjs': { install: () => ({ quit: say('install') }), ...updates },
  };
  vm.runInNewContext(`(function (require, __dirname) {${readFileSync(join(checkout, 'desktop/main.cjs'), 'utf8')}\n})`, { console, process: { argv, umask() {}, exit: (code: number) => { did.push(`exit ${code}`); throw new Error('ended'); }, on: (name: string, run: () => void) => signals.on(name, run) }, Error, setTimeout })(
    (name: string) => { if (!(name in modules)) throw new Error(`Not expected: ${name}`); return modules[name]; }, '/invented');
  await Bun.sleep(20);
  return { app, did, signals, power, told, contents, session, saved: (url: string, state: string) => given.told!(url, state), locks: () => locks, leave: () => app.emit('before-quit', { preventDefault() {} }), ended: () => until(() => did.includes('exit'), 2_000),
    /** The red button or Command-W. A window that is not kept open goes away. */
    close: async () => { let stays = false; win.emit('close', { preventDefault: () => { stays = true; } }); if (!stays) win.destroy(); await Bun.sleep(5); } };
}

test('quitting closes the window first, then hands over to the updater', async () => {
  const lumen = await start();
  lumen.leave();
  await lumen.ended();
  expect(lumen.did).toEqual(['show', 'window gone', 'install', 'engine stopped', 'exit']);
});

test('the updater that ends Lumen starts no other install', async () => {
  const lumen = await start();
  lumen.signals.emit('SIGTERM');
  await lumen.ended();
  expect(lumen.did).toEqual(['show', 'window gone', 'engine stopped', 'exit']);
});

test('a build that is only tried shows nothing, until the person asks for Lumen', async () => {
  const lumen = await start({ unseen: () => true, reveal: () => true });
  expect(lumen.did).toEqual(['accessory']);
  lumen.app.emit('activate');
  expect(lumen.did).toEqual(['accessory', 'regular', 'forward', 'show', 'activate']);
  lumen.app.emit('second-instance');
  expect(lumen.did.slice(5)).toEqual(['forward']);

  const other = await start({ unseen: () => true });
  other.signals.emit('SIGTERM');
  await other.ended();
  expect(other.did).toEqual(['accessory', 'window gone', 'engine stopped', 'exit']);
});

test('someone who asks for Lumen just as it is closed again gets it back', async () => {
  const lumen = await start({ unseen: () => true, reveal: () => false });
  lumen.app.emit('second-instance');
  expect(lumen.did).toContain('relaunch');
});

test('closing the window asks about unsent text once, like quitting, and only then installs', async () => {
  const answers = [false, true];
  let asked = 0;
  const lumen = await start({}, async () => { asked += 1; return answers.shift()!; });
  await lumen.close();
  expect(asked).toBe(1);
  expect(lumen.did).toEqual(['show']);
  await lumen.close();
  await lumen.ended();
  expect(asked).toBe(2);
  expect(lumen.did).toEqual(['show', 'window gone', 'install', 'engine stopped', 'exit']);
});

test('a Mac that shuts down is not kept waiting by a question about an answer', async () => {
  const how: { update: boolean; off: boolean }[] = [];
  const lumen = await start({}, async (_win, _dialog, _vi, given) => { how.push({ ...given }); return given.off; });
  await lumen.close();
  lumen.power.emit('shutdown');
  expect(lumen.did).toEqual(['show', 'questions closed']);
  lumen.leave();
  await lumen.ended();
  expect(how).toEqual([{ update: false, off: false }, { update: false, off: true }]);
  expect(lumen.did).toContain('engine stopped');
});

test('a start that someone asked for comes to the front, and its window is theirs', async () => {
  const taken: string[] = [];
  const lumen = await start({ asked: () => true, reveal: () => { taken.push('marker'); return true; } });
  expect(lumen.did).toEqual(['forward', 'show']);
  expect(taken).toEqual(['marker']);
});

test('a copy that updates use opens the installed app and does nothing else', async () => {
  const opened: string[] = [];
  const copy = await start({ astray: () => async () => { opened.push('installed app'); }, unseen: () => { opened.push('unseen'); return true; } });
  await copy.ended();
  expect([opened, copy.did, copy.locks()]).toEqual([['installed app'], ['exit'], 0]);
  const failed = await start({ astray: () => async () => { throw new Error('no answer'); } });
  await failed.ended();
  expect([failed.did, failed.locks()]).toEqual([['exit'], 0]);
  expect((await start({ astray: () => null })).locks()).toBe(1);
});

test('a switch ends the installed app before anything opens', async () => {
  await expect(start({}, undefined, ['Lumen', '--remote-debugging-port=1'])).rejects.toThrow('ended');
});

test('a window that ends by itself says what was lost, and Lumen ends', async () => {
  const lumen = await start();
  lumen.contents.emit('render-process-gone');
  await lumen.ended();
  expect(lumen.told).toHaveLength(1);
  expect(lumen.told[0]).toMatchObject({ message: 'Lumen stopped unexpectedly', detail: expect.stringMatching(/^Text and files that you had not sent yet may be lost\. Your data is still in place\./) });
  expect(lumen.did.slice(-1)).toEqual(['exit']);
});

test('the page hears how a download ended, as long as there is a window', async () => {
  const lumen = await start();
  const sent: unknown[][] = [];
  Object.assign(lumen.contents, { send: (...words: unknown[]) => { sent.push(words); } });
  lumen.saved('blob:http://127.0.0.1:1/a', 'completed');
  expect(sent).toEqual([['lumen:downloaded', 'blob:http://127.0.0.1:1/a', 'completed']]);
  // The window can be gone by the time that a file is there.
  lumen.leave();
  await lumen.ended();
  lumen.saved('blob:http://127.0.0.1:1/b', 'interrupted');
  expect(sent.length).toBe(1);
});

/** Every way out of Lumen goes past the files that are being saved. */
test.each(['quit', 'close', 'signal'] as const)('a file that is being saved gets there before the window goes (%s)', async (way) => {
  let saved!: () => void;
  const waits: number[] = [];
  const lumen = await start({}, undefined, undefined, { leave: (most) => { waits.push(most); return new Promise<void>((done) => { saved = done; }); }, clear: () => { lumen.did.push('folder empty'); } });
  if (way === 'quit') lumen.leave();
  else if (way === 'close') await lumen.close();
  else lumen.signals.emit('SIGTERM');
  await Bun.sleep(20);
  expect(lumen.did).toEqual(['show']);
  expect(waits).toEqual([60_000]);
  saved();
  await lumen.ended();
  expect(lumen.did.filter((what) => what !== 'install')).toEqual(['show', 'window gone', 'engine stopped', 'folder empty', 'exit']);
});

test('a Mac that shuts down does not wait long for a file', async () => {
  const waits: number[] = [];
  const lumen = await start({}, undefined, undefined, { leave: (most) => { waits.push(most); return undefined; }, clear() {} });
  lumen.power.emit('shutdown');
  lumen.leave();
  await lumen.ended();
  expect(waits).toEqual([5_000]);
});

test('only files that the page made are saved', async () => {
  const taken: unknown[] = [];
  const lumen = await start({}, undefined, undefined, { leave: () => undefined, clear() {}, take: (_event, item) => { taken.push(item); } });
  let refused = 0;
  const event = { preventDefault: () => { refused += 1; } };
  const own = { getURL: () => 'blob:http://127.0.0.1:1/x' };
  lumen.session.emit('will-download', event, own);
  lumen.session.emit('will-download', event, { getURL: () => 'https://example.com/x' });
  expect([taken, refused]).toEqual([[own], 1]);
});
