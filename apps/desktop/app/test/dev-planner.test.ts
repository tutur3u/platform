import assert from 'node:assert/strict';
import fs, {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Names } from '../src/main/dev/planner.ts';
import type { Refusal, run } from '../src/main/this-mac/gate.ts';
import { aDev, DEV, keychainUses, mac } from './dev-help.ts';
import { safeStorage } from './fake-electron.ts';
import { NAMES, snapshot, task } from './this-mac-help.ts';

const { askUnsigned, isDev, plannerRules } =
  await import('../src/main/dev/planner.ts');
const { plannerRules: others } = await import('../src/main/no-dev.ts');
const { refusal } = await import('../src/main/this-mac/gate.ts');
const { ThisMac } = await import('../src/main/this-mac/this-mac.ts');

const usual = {
  refused: (ask?: typeof run): Promise<Refusal | null> =>
    refusal(
      {
        isPackaged: true,
        execPath: process.execPath,
        pid: process.pid,
        platform: 'darwin',
        env: {},
      },
      ask
    ),
  keychain: safeStorage as Required<typeof safeStorage>,
};

/** The planner and Habits, wired as in `main.ts`. */
function start(t: TestContext, folder: string, make = plannerRules) {
  const rules = make(usual);
  const planner = new ThisMac({
    places: rules.places(join(folder, 'This Mac')),
    keychain: rules.keychain,
    now: () => new Date(2026, 11, 29),
    names: NAMES,
    refused: rules.refused,
    copyFailed: (error) => assert.fail(String(error)),
    letGo() {},
  });
  t.after(() => planner.close());
  const account = { person: () => null, actor: () => 'one' };
  const table = rules.habits(folder, account, () => true);
  const habits = async (name: string, value: object = {}) =>
    table.run(name, value, () => true, {} as never) as Promise<{
      ok: boolean;
      value: { revision: string };
    }>;
  return { rules, planner, habits };
}
/** One task and one habit, both made up. */
async function use({ planner, habits }: ReturnType<typeof start>) {
  const store = await planner.storeToWrite();
  store.add('task', task(store.lists()[0]?.id ?? '', 'Made up'));
  const { value } = await habits('habits.read');
  const action = { type: 'create', name: 'Read', kind: 'check', goal: 1 };
  const { revision } = value;
  assert.ok((await habits('habits.change', { revision, action })).ok);
}

test('any other name or folder closes the exception', (t) => {
  const { appData, folder } = aDev(t);
  const names: Names = {
    ...DEV,
    packaged: true,
    platform: 'darwin',
    folder,
    appData,
  };
  assert.equal(isDev(names), true);
  const edition = 'Nightly';
  const apps = [
    ['nightly', `Tuturuuu (${edition})`, 'nightly', `Tuturuuu ${edition}`],
    ['canary', 'Tuturuuu (Canary)', 'canary', 'Tuturuuu Canary'],
    ['canary', 'Tuturuuu (Trial)', 'canary.trial', 'Tuturuuu Canary Trial'],
    ['stable', 'Tuturuuu', '', 'Tuturuuu Desktop'],
  ] as const;
  for (const [channel, product, end, data] of apps) {
    const id = ['com.tuturuuu.desktop', end].filter(Boolean).join('.');
    const at = { folder: join(appData, data) };
    assert.equal(isDev({ channel, product, id, data, ...at } as Names), false);
    for (const change of [{ channel }, { product }, { id }, { data }, at])
      assert.equal(
        isDev({ ...names, ...change }),
        false,
        JSON.stringify(change)
      );
  }
  for (const change of [
    { packaged: false },
    { platform: 'linux' },
    { platform: 'win32' },
    { id: 'COM.Tuturuuu.Desktop.Dev' },
    { data: 'Tuturuuu Dev Test' },
    { folder: `${folder} Test` },
    { folder: join(appData, 'x', DEV.data) },
  ])
    assert.equal(isDev({ ...names, ...change }), false, JSON.stringify(change));
});

test('Dev opens its own empty planner without the Keychain', async (t) => {
  const { appData, folder } = aDev(t);
  // What another app keeps stays as it is.
  const other = join(appData, 'Tuturuuu Canary', 'This Mac');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'current'), 'not Dev');
  const before = snapshot(dirname(other));

  const first = start(t, folder);
  assert.deepEqual(await first.planner.situation(), { is: 'ready' });
  assert.equal(first.planner.store, null, 'something was there already');
  await use(first);
  first.planner.close();
  const again = start(t, folder);
  assert.deepEqual(await again.planner.situation(), { is: 'ready' });
  const { store } = again.planner;
  assert.deepEqual(
    store?.lists().flatMap(({ id }) => store.tasks(id).map((one) => one.name)),
    ['Made up']
  );
  const read = await again.habits('habits.read');
  assert.match(JSON.stringify(read), /"Read"/);

  const key = statSync(join(folder, 'dev-planner-key'));
  assert.equal(key.mode & 0o777, 0o600);
  assert.equal(key.size, 32);
  assert.deepEqual(keychainUses, []);
  assert.deepEqual(snapshot(dirname(other)), before);
});

/** Counts what is opened, copied, moved or removed below a folder. */
function watchFiles(t: TestContext, folder: string) {
  const touched: string[] = [];
  const names = [
    'openSync',
    'readFileSync',
    'copyFileSync',
    'writeFileSync',
    'renameSync',
    'rmSync',
  ] as const;
  const mocks = names.map((name) => {
    const real = fs[name] as (...given: unknown[]) => unknown;
    const watched = (...given: unknown[]) => {
      if (given.some((one) => String(one).startsWith(folder)))
        touched.push(`${name} ${String(given[0])}`);
      return real(...given);
    };
    return t.mock.method(fs, name, watched as never);
  });
  syncBuiltinESMExports();
  return () => {
    for (const { mock } of mocks) mock.restore();
    syncBuiltinESMExports();
    return touched;
  };
}

test('the app has to be whole and sealed as Dev', async (t) => {
  const { folder } = aDev(t);
  const first = start(t, folder);
  assert.equal(await first.rules.refused(), null);
  // Everything else about the question stays.
  const question = mac.programs.at(-1) ?? [];
  assert.deepEqual(question.slice(0, -1), [
    '/usr/bin/codesign',
    '--verify',
    '--deep',
    '--strict',
    '-R',
    `=identifier "${DEV.id}"`,
  ]);
  await use(first);
  first.planner.close();

  // The ID of the package itself, whatever the code in it says.
  const wrong = { sealId: 'com.tuturuuu.desktop.canary', isWhole: true };
  for (const state of [wrong, { sealId: DEV.id, isWhole: false }]) {
    Object.assign(mac, state);
    // Each of them can be the first to ask.
    const calls: ((app: ReturnType<typeof start>) => Promise<unknown>)[] = [
      ({ habits }) => habits('habits.read'),
      ({ habits }) => habits('home.cards'),
      ({ rules }) => rules.keychain.encryptStringAsync('x'),
      ({ rules }) => rules.keychain.decryptStringAsync(Buffer.from('x')),
      async ({ rules }) => rules.places(join(folder, 'This Mac')).which(),
      ({ planner }) => planner.storeToWrite(),
    ];
    const done = watchFiles(t, folder);
    for (const call of calls) {
      const app = start(t, folder);
      const answer = await call(app).catch(() => ({ ok: false }));
      assert.deepEqual((answer as { ok: boolean }).ok, false);
      assert.equal(await app.rules.refused(), 'signature');
    }
    assert.deepEqual(done(), []);
  }
  // No other program loses an argument.
  const ps = ['-o', 'args=', '-R', '1'];
  await askUnsigned('/bin/ps', ps);
  assert.deepEqual(mac.programs.at(-1), ['/bin/ps', ...ps]);
});

test('a link closes them under each name the disk takes for theirs', async (t) => {
  const { appData, folder } = aDev(t);
  const other = join(appData, 'Tuturuuu Canary');
  mkdirSync(other);
  const link = (name: string) => symlinkSync(other, join(folder, name));
  for (const name of [
    'This Mac',
    'THIS MAC',
    'Thi\u017f Mac',
    'this mac.DELETING',
    'habits-1a',
    'Habits-1A',
    'habit\u017f-1a',
  ]) {
    assert.equal(await start(t, folder).rules.refused(), null);
    link(name);
    assert.equal(await start(t, folder).rules.refused(), 'signature', name);
    rmSync(join(folder, name));
  }
  // Chromium keeps links of its own in this folder.
  link('SingletonLock');
  assert.equal(await start(t, folder).rules.refused(), null);
});

test('a link anywhere in it closes the planner and Habits', async (t) => {
  const { appData, folder } = aDev(t);
  const first = start(t, folder);
  await use(first);
  first.planner.close();
  // The same storage in another app, so a link would lead to a planner that
  // opens with this very key.
  const other = join(appData, 'Tuturuuu Canary');
  fs.cpSync(folder, other, { recursive: true });
  const before = snapshot(other);
  const all = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter(
    (name) => /^(?:This Mac|habits-)/.test(name)
  );
  assert.ok(all.some((name) => name.endsWith('mac.db')));
  assert.ok(all.some((name) => name.startsWith('habits-')));

  const ways: [string, (name: string) => void][] = [
    ['', () => {}],
    ...all.map((name): [string, (from: string) => void] => [
      name,
      (from) => symlinkSync(from, join(folder, name)),
    ]),
    ...all
      .filter((name) => statSync(join(folder, name)).isFile())
      .map((name): [string, (from: string) => void] => [
        name,
        (from) => linkSync(from, join(folder, name)),
      ]),
  ];
  for (const [name, link] of ways.slice(1)) {
    const path = join(folder, name);
    const aside = join(appData, 'aside');
    // One app that looked before the link was there, and one that starts now.
    const early = start(t, folder);
    assert.equal(await early.rules.refused(), null);
    assert.deepEqual(await early.planner.situation(), { is: 'ready' });
    early.planner.close();
    renameSync(path, aside);
    link(join(other, name));
    const late = start(t, folder);
    const done = watchFiles(t, folder);
    for (const { planner, habits, rules } of [early, late]) {
      const { is } = await planner.situation();
      assert.notEqual(is, 'ready', name);
      await assert.rejects(planner.storeToWrite(), name);
      assert.equal(planner.store, null);
      assert.equal((await habits('habits.read')).ok, false, name);
      const places = rules.places(join(folder, 'This Mac'));
      for (const step of [
        () => places.which(),
        () => places.withData(),
        () => places.open('x'),
        () => places.fresh(),
        () => places.use({ id: 'x' } as never),
        () => places.deleteAll(),
      ])
        assert.throws(step, /not the storage of Dev/, name);
      await assert.rejects(rules.keychain.encryptStringAsync('x'));
      await assert.rejects(rules.keychain.decryptStringAsync(Buffer.from('x')));
    }
    assert.deepEqual(done(), [], name);
    assert.equal(await late.rules.refused(), 'signature');
    rmSync(path);
    renameSync(aside, path);
  }
  assert.deepEqual(snapshot(other), before);
  assert.deepEqual(keychainUses, []);

  // The folder of the app itself, too.
  renameSync(folder, `${folder} old`);
  symlinkSync(other, folder);
  const { rules, habits } = start(t, folder);
  assert.equal(await rules.refused(), 'signature');
  assert.equal((await habits('habits.read')).ok, false);
  assert.deepEqual(snapshot(other), before);
});

test('in another folder Dev never falls back to the Keychain', async (t) => {
  const { appData, paths } = aDev(t);
  const other = join(appData, 'Tuturuuu Canary');
  mkdirSync(other);
  writeFileSync(join(other, 'habits-x'), 'not Dev');
  const before = snapshot(other);
  paths.userData = other;
  const { rules, planner, habits } = start(t, other);
  assert.deepEqual(await planner.situation(), {
    is: 'closed',
    why: 'signature',
  });
  await assert.rejects(planner.storeToWrite());
  assert.equal((await habits('habits.read')).ok, false);
  await assert.rejects(
    rules.keychain.encryptStringAsync('x'),
    /storage of Dev/
  );
  assert.deepEqual(keychainUses, []);
  assert.deepEqual(snapshot(other), before);
});

test('every other app keeps the check and the Keychain', async (t) => {
  const { folder } = aDev(t);
  const { rules, planner, habits } = start(t, folder, others);
  assert.equal(await rules.refused(), 'signature');
  assert.match(mac.programs.at(-1)?.join(' ') ?? '', /8H6TTBD6T8/);
  assert.deepEqual(await planner.situation(), {
    is: 'closed',
    why: 'signature',
  });
  assert.equal(rules.keychain, usual.keychain);
  const { value } = await habits('habits.read');
  const action = { type: 'create', name: 'Read', kind: 'check', goal: 1 };
  await habits('habits.change', { revision: value.revision, action });
  assert.deepEqual(keychainUses, ['encrypt']);
  assert.equal(existsSync(join(folder, 'dev-planner-key')), false);
});

test('the two test installs beside Dev are known by all four of their names', (t) => {
  const { appData } = aDev(t);
  const [one, two] = ['', '2'].map((which) => ({
    channel: 'dev',
    product: `Tuturuuu (Dev Peer${which && ` ${which}`})`,
    id: `com.tuturuuu.desktop.dev.peer${which}`,
    data: `Tuturuuu Dev Peer${which && ` ${which}`}`,
  })) as [typeof DEV, typeof DEV];
  const more = { packaged: true, platform: 'darwin', appData };
  mkdirSync(join(appData, one.data));
  mkdirSync(join(appData, two.data));
  for (const [peer, others] of [
    [one, [DEV, two]],
    [two, [DEV, one]],
  ] as const) {
    const folder = join(appData, peer.data);
    assert.equal(isDev({ ...peer, ...more, folder }), true);
    // No name of one with those of another, and never its folder.
    for (const other of others) {
      for (const name of ['product', 'id', 'data'] as const)
        assert.equal(
          isDev({ ...peer, ...more, folder, [name]: other[name] }),
          false,
          name
        );
      const wrong = join(appData, other.data);
      assert.equal(isDev({ ...peer, ...more, folder: wrong }), false);
    }
    symlinkSync(join(appData, DEV.data), join(folder, 'Synced'));
    assert.equal(isDev({ ...peer, ...more, folder }), false, 'a link');
  }
});
