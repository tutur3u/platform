import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import type { ChannelHost } from '../src/main/updates/channels.ts';
import type { Leave } from '../src/main/updates/leave.ts';
import { BaseWindow, seen } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { createChannelDriver, EDITIONS, readOffer } =
  await import('../src/main/updates/channels.ts');
const { useLanguage } = await import('../src/main/language.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

const ZIP = 'zip bytes';
const ARM = Buffer.from('cffaedfe0c000001', 'hex');
const INTEL = Buffer.from('cffaedfe07000001', 'hex');
const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');
type To = 'stable' | 'nightly';

const listOf = (to: To) => ({
  version: '1.2.3',
  build: 10203,
  name: EDITIONS[to].name,
  app: EDITIONS[to].id,
  processor: 'arm64',
  macos: '13.0',
  files: {
    zip: { name: EDITIONS[to].zip, size: ZIP.length, sha256: sha256(ZIP) },
  },
});

/** An invented Mac with this app in its folder for apps. */
function mac(
  t: test.TestContext,
  to: To,
  changes: Partial<ChannelHost> = {},
  leave?: Leave
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'channels-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [apps, own, temporary] = ['apps', 'own', 'temporary'].map((name) => {
    const path = join(root, name);
    mkdirSync(path);
    return path;
  }) as [string, string, string];
  const { name, id, base, zip } = EDITIONS[to];
  const bundle = `${name}.app`;
  const now = {
    list: JSON.stringify(listOf(to)),
    zip: ZIP,
    status: 200,
    entries: `${bundle}/\n${bundle}/Contents/Info.plist\n`,
    /** What is in the app that the zip holds. */
    info: {
      CFBundleIdentifier: id,
      CFBundleName: name,
      CFBundleExecutable: name,
      CFBundleShortVersionString: '1.2.3',
    } as Record<string, string>,
    program: ARM,
    assessment: 'accepted\nsource=Notarized Developer ID\n',
    /** The tool that says no. */
    refuses: '',
    launched: '',
    /** The apps that macOS has marked as a download. */
    marked: new Set<string>(),
    /** The mark can not be taken off. */
    staysMarked: false,
    unpacked: () => {},
  };
  const asked: { url: string; init: RequestInit }[] = [];
  const ran: string[][] = [];
  const opened: string[] = [];
  const write = (path: string, info = now.info) => {
    mkdirSync(join(path, 'Contents/MacOS'), { recursive: true });
    writeFileSync(join(path, 'Contents/Info.plist'), JSON.stringify(info));
    writeFileSync(join(path, 'Contents/MacOS', name), now.program);
  };
  const driver = createChannelDriver(
    {
      channel: to === 'stable' ? 'nightly' : 'stable',
      ...{ platform: 'darwin', arch: 'arm64', isPackaged: true },
      execPath: join(apps, 'This.app/Contents/MacOS/This'),
      system: () => '14.5',
      folders: () => [apps, own],
      temporary: () => temporary,
      async fetch(url, init) {
        asked.push({ url, init });
        if (init.method === 'HEAD')
          return new Response(null, {
            status: now.status,
            headers: { 'content-length': String(now.zip.length) },
          });
        const body = url.endsWith('latest.json') ? now.list : now.zip;
        return new Response(body, { status: now.status });
      },
      async run(file, args) {
        ran.push([file, ...args]);
        const tool = file.split('/').at(-1);
        if (tool === now.refuses) throw new Error('No');
        if (tool === 'ditto') {
          const ready = join(String(args.at(-1)), bundle);
          write(ready);
          now.marked.add(ready);
          now.unpacked();
        }
        if (tool === 'xattr') {
          const path = String(args.at(-1));
          if (!now.staysMarked) now.marked.delete(path);
        }
        if (tool === 'find') {
          const path = String(args[0]);
          const isMarked = now.marked.has(path);
          // Not the app itself, but something in it.
          const stdout = isMarked ? `${path}/Contents/Info.plist\n` : '';
          return { stdout, stderr: '' };
        }
        const stdout =
          tool === 'plutil'
            ? readFileSync(String(args.at(-1)), 'utf8')
            : tool === 'unzip'
              ? now.entries
              : '';
        return { stdout, stderr: tool === 'spctl' ? now.assessment : '' };
      },
      async launch(path) {
        opened.push(path);
        return now.launched;
      },
      ...changes,
    },
    leave
  );
  seen.windows.length = 0;
  seen.boxes.length = 0;
  seen.button = 1;
  new BaseWindow();
  useLanguage('en');
  t.after(() => useLanguage(null));
  t.mock.method(console, 'warn', () => {});
  return {
    ...{ driver, now, asked, ran, opened, write, base, zip, bundle },
    ...{ apps, own, temporary, target: join(apps, bundle) },
  };
}

/** Nothing was opened or left behind, and the person was told so. */
async function refused(on: ReturnType<typeof mac>, to: To) {
  assert.equal(await on.driver.open(to), false);
  await turn();
  assert.deepEqual(on.opened, []);
  assert.deepEqual(readdirSync(on.temporary), []);
  assert.equal(seen.boxes.length, 2);
  assert.match(seen.boxes[1]?.message ?? '', /couldn’t be opened$/);
}

for (const to of ['stable', 'nightly'] as const)
  test(`${to} is downloaded, checked and opened beside this app`, async (t) => {
    const on = mac(t, to);
    assert.equal(await on.driver.open(to), true);
    assert.deepEqual(on.opened, [on.target]);
    assert.deepEqual(readdirSync(on.apps), [on.bundle]);
    assert.deepEqual(readdirSync(on.temporary), []);
    assert.deepEqual(
      on.asked.map(({ url }) => url),
      [`${on.base}latest.json`, `${on.base}1.2.3/${on.zip}`]
    );
    for (const { init } of on.asked) {
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
    }
    // Once before the app is in its place, and once there.
    const signed = on.ran.filter(([file]) => file === '/usr/bin/codesign');
    assert.equal(signed.length, 2);
    assert.equal(signed[1]?.at(-1), on.target);
    for (const call of signed) {
      const rule = call.at(-2) ?? '';
      assert.ok(rule.includes(`identifier "${EDITIONS[to].id}" and`));
      assert.ok(rule.includes('subject.OU] = "8H6TTBD6T8"'));
      assert.ok(call.includes('--strict') && call.includes('--deep'));
    }
  });

/** The tools that ran, in order, with what they were asked to do to the mark. */
const steps = (ran: string[][]) =>
  ran.map((call) =>
    call.includes('-d') ? 'unmark' : (call[0]?.split('/').at(-1) ?? '')
  );

test('a download loses its mark only after every check, and before it is moved', async (t) => {
  const on = mac(t, 'nightly');
  assert.equal(await on.driver.open('nightly'), true);
  const all = steps(on.ran);
  const at = all.indexOf('unmark');
  assert.equal(all.lastIndexOf('unmark'), at);
  for (const tool of ['codesign', 'spctl', 'plutil'])
    assert.ok(all.indexOf(tool) >= 0 && all.indexOf(tool) < at, tool);
  const path = on.ran[at]?.at(-1) ?? '';
  assert.ok(path.startsWith(on.temporary) && path.endsWith(on.bundle));
  assert.equal(on.now.marked.size, 0);
});

test('what no check has let through keeps its mark', async (t) => {
  for (const refuses of ['codesign', 'spctl', 'plutil']) {
    const on = mac(t, 'nightly');
    on.now.refuses = refuses;
    await refused(on, 'nightly');
    assert.equal(steps(on.ran).includes('unmark'), false);
  }
});

test('a download that stays marked is not installed', async (t) => {
  const on = mac(t, 'nightly');
  on.now.staysMarked = true;
  await refused(on, 'nightly');
  assert.equal(existsSync(on.target), false);
});

test('an app that is there already loses its mark after its checks', async (t) => {
  const on = mac(t, 'nightly');
  on.write(on.target);
  on.now.marked.add(on.target);
  assert.equal(await on.driver.open('nightly'), true);
  assert.equal(on.now.marked.size, 0);
  assert.ok(steps(on.ran).indexOf('unmark') > steps(on.ran).indexOf('plutil'));
  // If that fails, it still opens, as it did before.
  on.now.marked.add(on.target);
  on.now.staysMarked = true;
  assert.equal(await on.driver.open('nightly'), true);
  assert.equal(on.opened.length, 2);
});

test('from a read-only copy, the way to the other version stays open', async (t) => {
  const execPath =
    '/private/var/folders/x/T/AppTranslocation/1/d/This.app/Contents/MacOS/This';
  const on = mac(t, 'stable', { execPath });
  await on.driver.refresh();
  assert.deepEqual(on.driver.ready(), ['stable']);
  assert.equal(await on.driver.open('stable'), true);
  assert.deepEqual(on.opened, [on.target]);
});

test('it listens before the other app opens, and stays if macOS opens nothing', async (t) => {
  const log: string[] = [];
  const leave = {
    forget: () => void log.push('forgets'),
    expect(to: string) {
      log.push(`listens for ${to}`);
      return () => void log.push('stays');
    },
  };
  let answer = async () => '';
  const launch = () => {
    log.push('opens');
    return answer();
  };
  const on = mac(t, 'nightly', { launch }, leave);
  assert.equal(await on.driver.open('nightly'), true);
  assert.deepEqual(log.splice(0), ['forgets', 'listens for nightly', 'opens']);
  answer = async () => 'No application knows how to open it';
  assert.equal(await on.driver.open('nightly'), false);
  assert.deepEqual(log.splice(0), [
    'forgets',
    'listens for nightly',
    'opens',
    'stays',
  ]);
  answer = () => Promise.reject(new Error('No'));
  assert.equal(await on.driver.open('nightly'), false);
  assert.deepEqual(log.splice(0), [
    'forgets',
    'listens for nightly',
    'opens',
    'stays',
  ]);
  // A no in the question, and an app that is not ours, come before all that.
  seen.button = 0;
  assert.equal(await on.driver.open('nightly'), false);
  seen.button = 1;
  on.now.refuses = 'codesign';
  assert.equal(await on.driver.open('nightly'), false);
  // The person chose anew each time, so an earlier choice counts no longer.
  assert.deepEqual(log, ['forgets', 'forgets']);
});

test('the question comes first, in both languages, and Cancel is the default', async (t) => {
  const on = mac(t, 'nightly');
  seen.button = 0;
  assert.equal(await on.driver.open('nightly'), false);
  useLanguage('vi');
  assert.equal(await on.driver.open('nightly'), false);
  const [en, vi] = seen.boxes;
  assert.match(en?.detail ?? '', /chats and files stay in this app/);
  assert.match(en?.detail ?? '', /Nothing is moved or deleted/);
  assert.match(en?.detail ?? '', /this one may quit by itself/);
  assert.match(vi?.detail ?? '', /ứng dụng này có thể tự thoát/);
  assert.match(vi?.detail ?? '', /vẫn ở trong ứng dụng này/);
  assert.match(vi?.detail ?? '', /Không có gì bị di chuyển hay xóa/);
  for (const box of [en, vi]) {
    assert.equal(box?.defaultId, 0);
    assert.equal(box?.cancelId, 0);
  }
  assert.deepEqual([on.asked, on.ran, on.opened], [[], [], []]);
  assert.equal(existsSync(on.target), false);
});

test('a locked app asks nothing and opens nothing', async (t) => {
  const on = mac(t, 'stable');
  setLocked(true);
  t.after(() => setLocked(false));
  assert.equal(await on.driver.open('stable'), false);
  assert.deepEqual([seen.boxes, on.asked, on.opened], [[], [], []]);
});

test('private versions are never offered or opened', async (t) => {
  const on = mac(t, 'stable');
  assert.deepEqual(on.driver.allowed(), []);
  await on.driver.refresh();
  assert.deepEqual(on.driver.allowed(), []);
  for (const to of ['canary', 'dev', 'nightly'] as const)
    // The last one is this app itself.
    assert.equal(await on.driver.open(to), false);
  assert.deepEqual(on.driver.ready(), ['stable']);
  assert.deepEqual(
    on.asked.map(({ url, init }) => [
      url,
      init.method ?? 'GET',
      init.credentials,
      init.redirect,
    ]),
    [
      [`${on.base}latest.json`, 'GET', 'omit', 'error'],
      [`${on.base}1.2.3/${on.zip}`, 'HEAD', 'omit', 'error'],
    ]
  );
  assert.deepEqual([seen.boxes, on.ran], [[], []]);
});

test('a missing or wrong-sized archive withdraws the offer without downloading it', async (t) => {
  const on = mac(t, 'nightly');
  await on.driver.refresh();
  assert.deepEqual(on.driver.ready(), ['nightly']);
  on.now.zip += 'changed';
  await on.driver.refresh();
  assert.deepEqual(on.driver.ready(), []);
  on.now.status = 404;
  await on.driver.refresh();
  assert.deepEqual(on.driver.ready(), []);
  assert.deepEqual(on.ran, []);
  assert.equal(
    on.asked.filter(
      ({ url, init }) => url.endsWith('.zip') && init.method !== 'HEAD'
    ).length,
    0
  );
});

for (const [name, changes] of [
  ['Intel', { arch: 'x64' }],
  ['Windows', { platform: 'win32' }],
  ['a run from source', { isPackaged: false }],
  ['an app elsewhere', { execPath: '/Volumes/X/A.app/Contents/MacOS/A' }],
] as const)
  test(`nothing happens on ${name}`, async (t) => {
    const on = mac(t, 'stable', changes);
    assert.equal(await on.driver.open('stable'), false);
    assert.deepEqual([seen.boxes, on.asked, on.ran], [[], [], []]);
  });

test('an app that is there is opened without a download', async (t) => {
  for (const place of ['apps', 'own'] as const) {
    const on = mac(t, 'nightly');
    const path = join(on[place], on.bundle);
    // It may be older, and then updates itself.
    on.write(path, { ...on.now.info, CFBundleShortVersionString: '1.0.0' });
    assert.equal(await on.driver.open('nightly'), true);
    assert.deepEqual(on.opened, [path]);
    assert.deepEqual(on.asked, []);
  }
});

test('another app with that name is neither opened nor replaced', async (t) => {
  const on = mac(t, 'stable');
  on.write(on.target, { ...on.now.info, CFBundleIdentifier: 'com.example' });
  const before = readFileSync(join(on.target, 'Contents/Info.plist'), 'utf8');
  await refused(on, 'stable');
  assert.deepEqual(on.asked, []);
  assert.equal(
    readFileSync(join(on.target, 'Contents/Info.plist'), 'utf8'),
    before
  );
});

test('a link in the place of the app is not followed', async (t) => {
  const on = mac(t, 'stable');
  on.write(join(on.own, 'Real.app'));
  symlinkSync(join(on.own, 'Real.app'), on.target);
  await refused(on, 'stable');
  assert.deepEqual(on.asked, []);
});

test('an app that appears during the download stays as it is', async (t) => {
  const on = mac(t, 'stable');
  on.now.unpacked = () => {
    mkdirSync(on.target);
    writeFileSync(join(on.target, 'mine'), 'kept');
  };
  await refused(on, 'stable');
  assert.deepEqual(readdirSync(on.target), ['mine']);
});

type Now = ReturnType<typeof mac>['now'];
for (const [name, change] of [
  ['a missing list', (now: Now) => (now.status = 404)],
  ['a list without a version', (now: Now) => (now.list = '{"version":null}')],
  ['a list that is too long', (now: Now) => (now.list += ' '.repeat(17000))],
  ['other bytes', (now: Now) => (now.zip = 'zip bytez')],
  ['fewer bytes', (now: Now) => (now.zip = 'zip')],
  ['more bytes', (now: Now) => (now.zip += '!')],
  [
    'a path out of the zip',
    (now: Now) => (now.entries += 'Tuturuuu.app/../../y\n'),
  ],
  ['a second thing in the zip', (now: Now) => (now.entries += 'Other.app/\n')],
  ['a wrong signature', (now: Now) => (now.refuses = 'codesign')],
  ['a refusal by macOS', (now: Now) => (now.refuses = 'spctl')],
  [
    'an app without notarization',
    (now: Now) => (now.assessment = 'source=Developer ID\n'),
  ],
  ['another processor', (now: Now) => (now.program = INTEL)],
  [
    'another version inside',
    (now: Now) => (now.info.CFBundleShortVersionString = '1.2.2'),
  ],
  [
    'another app inside',
    (now: Now) => (now.info.CFBundleIdentifier = 'com.example'),
  ],
] as const)
  test(`${name} installs nothing`, async (t) => {
    const on = mac(t, 'stable');
    change(on.now);
    await refused(on, 'stable');
    assert.equal(existsSync(on.target), false);
  });

test('an app that macOS does not open counts as not opened', async (t) => {
  const on = mac(t, 'stable');
  on.now.launched = 'No';
  assert.equal(await on.driver.open('stable'), false);
  await turn();
  assert.equal(seen.boxes.length, 2);
});

test('a second choice waits for nothing while the first one runs', async (t) => {
  const on = mac(t, 'stable');
  const first = on.driver.open('stable');
  assert.equal(await on.driver.open('stable'), false);
  assert.equal(await first, true);
  assert.equal(on.opened.length, 1);
});

test('a list is read strictly and names no address', () => {
  const { stable } = EDITIONS;
  const list = listOf('stable');
  const read = (value: object, system = '14.5') =>
    readOffer(JSON.stringify(value), stable, system);
  assert.deepEqual(read({ ...list, url: 'https://example.com' }), {
    ...{ version: '1.2.3', size: ZIP.length, sha256: sha256(ZIP) },
  });
  assert.doesNotThrow(() => read(list, '13'));
  assert.throws(() => read(list, '12.7.6'), /too old/);
  const zip = list.files.zip;
  for (const wrong of [
    { app: EDITIONS.nightly.id },
    { name: EDITIONS.nightly.name },
    { processor: 'x64' },
    { macos: 13 },
    { version: '1.2' },
    { version: '../1.2.3' },
    { files: {} },
    { files: { zip: { ...zip, name: EDITIONS.nightly.zip } } },
    { files: { zip: { ...zip, size: 0 } } },
    { files: { zip: { ...zip, size: 300_000_001 } } },
    { files: { zip: { ...zip, sha256: 'A'.repeat(64) } } },
  ])
    assert.throws(() => read({ ...list, ...wrong }), /offers no such app/);
  assert.throws(() => readOffer('<html>', stable, '14.5'), /can not be read/);
});

test('the Canary build does not rename the public Nightly', () => {
  const file = new URL('../src/main/updates/channels.ts', import.meta.url);
  const source = readFileSync(file, 'utf8');
  // Joined, so that build does not rename these lines either.
  const id = ['com.tuturuuu.desktop', 'nightly'].join('.');
  const name = ['Tuturuuu', '(Nightly)'].join(' ');
  assert.equal(source.includes(id) || source.includes(name), false);
  assert.equal(EDITIONS.nightly.id, id);
  assert.equal(EDITIONS.nightly.name, name);
});
