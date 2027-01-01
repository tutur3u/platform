import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { cp } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import type { ChannelHost } from '../src/main/updates/channels.ts';
import { app, BaseWindow, seen } from './fake-electron.ts';
import { temporary } from './this-mac-help.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { EDITIONS } = await import('../src/main/updates/channels.ts');
const { offerPlace } = await import('../src/main/updates/place.ts');
const { startAgain } = await import('../src/main/updates/again.ts');
const { useLanguage } = await import('../src/main/language.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

const ARM = Buffer.from('cffaedfe0c000001', 'hex');
/** Every build runs these tests, but only the public ones have a place. */
const PLACED = 'nightly';
const { name, id } = EDITIONS[PLACED];
const bundle = `${name}.app`;
/** What runs once this one has ended, with the message in case it fails. */
const started = (path: string) =>
  startAgain(
    { path, program: join(realpathSync(path), 'Contents/MacOS', name) },
    {
      title: `${name} didn’t open again`,
      body: 'It’s in your Applications folder. Open it from there. Your chats and files are still there.',
    }
  );
const turn = () => new Promise((resolve) => setImmediate(resolve));

/** Nightly runs from a read-only copy on an invented Mac. */
function mac(t: test.TestContext, changes: Partial<ChannelHost> = {}) {
  const root = temporary(t);
  const apps = join(root, 'apps');
  const own = join(root, 'own');
  const copy = join(root, 'AppTranslocation/1/d', bundle);
  for (const path of [apps, own]) mkdirSync(path);
  const version = app.getVersion();
  const write = (path: string, version: string) => {
    mkdirSync(join(path, 'Contents/MacOS'), { recursive: true });
    writeFileSync(
      join(path, 'Contents/Info.plist'),
      JSON.stringify({
        CFBundleIdentifier: id,
        CFBundleName: name,
        CFBundleExecutable: name,
        CFBundleShortVersionString: version,
      })
    );
    writeFileSync(join(path, 'Contents/MacOS', name), ARM);
  };
  write(copy, version);
  const marked = new Set([join(apps, bundle)]);
  const now = { refuses: '' };
  const ran: string[] = [];
  const again: { execPath?: string; args?: string[] }[] = [];
  t.mock.method(app, 'relaunch', (how: object) => void again.push(how));
  const quits = t.mock.method(app, 'quit', () => {});
  t.mock.method(console, 'warn', () => {});
  const host: Partial<ChannelHost> = {
    ...{ channel: PLACED, platform: 'darwin', arch: 'arm64' },
    isPackaged: true,
    execPath: join(copy, 'Contents/MacOS', name),
    folders: () => [apps, own],
    async run(file, args) {
      const tool = file.split('/').at(-1) ?? '';
      const path = String(args.at(-1));
      ran.push(args.includes('-d') ? 'unmark' : tool);
      if (tool === now.refuses) throw new Error('No');
      if (tool === 'ditto') {
        await cp(String(args[0]), path, { recursive: true });
        marked.add(path);
      }
      if (args.includes('-d')) marked.delete(path);
      const stdout =
        tool === 'plutil'
          ? readFileSync(path, 'utf8')
          : tool === 'find' && marked.has(String(args[0]))
            ? `${args[0]}/Contents/Info.plist\n`
            : '';
      const stderr = tool === 'spctl' ? 'source=Notarized Developer ID\n' : '';
      return { stdout, stderr };
    },
    ...changes,
  };
  seen.windows.length = 0;
  seen.boxes.length = 0;
  seen.button = 1;
  const window = new BaseWindow();
  useLanguage('en');
  t.after(() => useLanguage(null));
  const offer = () => offerPlace(() => window as never, host);
  const target = join(apps, bundle);
  return {
    ...{ offer, now, ran, again, quits, marked, write, apps, own, target },
    version,
  };
}

test('the app that macOS copied loses its mark, and starts anew from there', async (t) => {
  for (const place of ['apps', 'own'] as const) {
    const on = mac(t);
    const path = join(on[place], bundle);
    on.write(path, on.version);
    on.marked.add(path);
    await on.offer();
    assert.equal(on.marked.has(path), false);
    assert.ok(on.ran.indexOf('unmark') > on.ran.indexOf('plutil'));
    assert.ok(on.ran.lastIndexOf('plutil') > on.ran.indexOf('unmark'));
    assert.equal(on.ran.includes('ditto'), false);
    assert.deepEqual(on.again, [started(path)]);
    assert.equal(on.quits.mock.callCount(), 1);
  }
});

test('from another folder, the app is copied, checked and put among the apps', async (t) => {
  const on = mac(t);
  on.marked.clear();
  await on.offer();
  assert.deepEqual(readdirSync(on.apps), [bundle]);
  assert.equal(on.marked.has(on.target), false);
  assert.deepEqual(on.again, [started(on.target)]);
  const first = on.ran.indexOf('unmark');
  for (const tool of ['codesign', 'spctl', 'plutil'])
    assert.ok(on.ran.indexOf(tool) < first, tool);
});

test('another version there is never replaced, and the person hears what to do', async (t) => {
  const on = mac(t);
  on.write(on.target, '9.9.9');
  await on.offer();
  assert.match(
    readFileSync(join(on.target, 'Contents/Info.plist'), 'utf8'),
    /9\.9\.9/
  );
  assert.ok(on.marked.has(on.target));
  assert.deepEqual([on.again, on.quits.mock.callCount()], [[], 0]);
  assert.match(seen.boxes[1]?.message ?? '', /couldn’t be put in Applications/);
  assert.match(seen.boxes[1]?.detail ?? '', /in Finder/);
});

test('a copy that a check refuses leaves nothing behind', async (t) => {
  for (const refuses of ['ditto', 'codesign', 'spctl', 'plutil']) {
    const on = mac(t);
    on.now.refuses = refuses;
    await on.offer();
    assert.deepEqual(readdirSync(on.apps), []);
    assert.equal(on.ran.includes('unmark'), false);
    assert.deepEqual([on.again, on.quits.mock.callCount()], [[], 0]);
    assert.equal(seen.boxes.length, 2);
  }
});

test('Later changes nothing, in both languages', async (t) => {
  const on = mac(t);
  seen.button = 0;
  await on.offer();
  useLanguage('vi');
  await on.offer();
  const [en, vi] = seen.boxes;
  assert.match(en?.message ?? '', /in Applications\?$/);
  assert.match(vi?.message ?? '', /vào thư mục Ứng dụng\?$/);
  assert.deepEqual([on.ran, on.again], [[], []]);
  assert.equal(existsSync(on.target), false);
});

test('a locked app asks only once it is open', async (t) => {
  const on = mac(t);
  setLocked(true);
  t.after(() => setLocked(false));
  const asked = on.offer();
  await turn();
  assert.equal(seen.boxes.length, 0);
  seen.button = 0;
  setLocked(false);
  await asked;
  assert.equal(seen.boxes.length, 1);
});

for (const [where, changes] of [
  ['in its place', { execPath: '/Applications/This.app/Contents/MacOS/This' }],
  ['from source', { isPackaged: false }],
  ['as Canary', { channel: 'canary' }],
  ['as Dev', { channel: 'dev' }],
  ['on Windows', { platform: 'win32' }],
] as const)
  test(`an app that runs ${where} asks nothing`, async (t) => {
    const on = mac(t, changes);
    await on.offer();
    assert.deepEqual([seen.boxes, on.ran], [[], []]);
  });
