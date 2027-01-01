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
import { app, safeStorage } from './fake-electron.ts';
import { aMac, NAMES, snapshot, task } from './this-mac-help.ts';

const { askUnsigned, isDev, plannerRules } =
  await import('../src/main/dev/planner.ts');
const { plannerRules: others } = await import('../src/main/no-dev.ts');
const { refusal } = await import('../src/main/this-mac/gate.ts');
const { ThisMac } = await import('../src/main/this-mac/this-mac.ts');
const { startVision } = await import('../src/main/vision/start.ts');
const { VISION } = await import('../src/main/vision/layout.ts');
const { goal, textOf, uuid } = await import('./vision-help.ts');

// Each start below listens for the end of the app.
app.setMaxListeners(0);
const quit = () => app.emit('will-quit');
const { layoutTable } = await import('../src/main/home/layout.ts');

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

const LAYOUT = [{ id: 'tasks', wide: true }];

/** The planner, Habits, the boards and the layout of Home, wired as in `main.ts`. */
function start(t: TestContext, folder: string, make = plannerRules) {
  const rules = make(usual);
  const places = rules.places(join(folder, 'This Mac'));
  const planner = new ThisMac({
    places,
    keychain: rules.keychain,
    now: () => new Date(2026, 11, 29),
    names: NAMES,
    refused: rules.refused,
    copyFailed: (error) => assert.fail(String(error)),
    letGo() {},
  });
  t.after(() => planner.close());
  const account = { person: () => null, actor: () => 'one' };
  let homeReads = 0;
  const cards = async () => {
    homeReads++;
    return () => [];
  };
  const table = rules.habits(folder, account, () => true, cards);
  const habits = async (name: string, value: object = {}) =>
    table.run(name, value, () => true, {} as never) as Promise<{
      ok: boolean;
      value: { revision: string };
    }>;
  const vision = startVision(rules);
  t.after(quit);
  const boards = async (name: string, value: object = {}) =>
    vision.run(name, value, () => true, {} as never);
  const scope = { person: 'A', workspace: 'W', session: 'S' };
  const layouts = rules.guard(layoutTable(folder, rules.keychain, () => scope));
  const home = async (name: string, value: object = {}) =>
    layouts.run(
      name,
      { session: scope.session, ...value },
      () => true,
      {} as never
    ) as Promise<{ ok: boolean; value: { layout: unknown } }>;
  return {
    ...{ rules, planner, habits, places, boards, home },
    homeReads: () => homeReads,
  };
}
/** One task, one habit, one board and one layout, all made up. */
async function use(app: ReturnType<typeof start>) {
  const { planner, habits, boards, home } = app;
  assert.ok((await habits('home.cards')).ok);
  assert.equal(app.homeReads(), 1);
  const store = await planner.storeToWrite();
  store.add('task', task(store.lists()[0]?.id ?? '', 'Made up'));
  const { value } = await habits('habits.read');
  const action = { type: 'create', name: 'Read', kind: 'check', goal: 1 };
  const { revision } = value;
  assert.ok((await habits('habits.change', { revision, action })).ok);
  const fields = { title: 'My board', content: textOf(goal(1)) };
  assert.ok((await boards('vision.add', { id: uuid(1), fields })).ok);
  const chosen = { revision: 'new', layout: LAYOUT };
  assert.ok((await home('home.customize', chosen)).ok);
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
  quit();
  const again = start(t, folder);
  assert.deepEqual(await again.planner.situation(), { is: 'ready' });
  const { store } = again.planner;
  assert.deepEqual(
    store?.lists().flatMap(({ id }) => store.tasks(id).map((one) => one.name)),
    ['Made up']
  );
  const read = await again.habits('habits.read');
  assert.match(JSON.stringify(read), /"Read"/);
  const seen = await again.boards('vision.boards');
  assert.match(JSON.stringify(seen), /"My board"/);
  assert.deepEqual((await again.home('home.layout')).value.layout, LAYOUT);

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
  // The first question is about the app. The Canary asks one more, about its
  // engine.
  const aboutApp = () =>
    mac.programs.find(([file]) => file === '/usr/bin/codesign') ?? [];
  await others(usual).refused();
  const theirs = aboutApp();
  mac.programs.length = 0;
  const first = start(t, folder);
  assert.equal(await first.rules.refused(), null);
  // Dev asks the same as every other app but for who signed it.
  const rule = theirs.indexOf('-R') + 1;
  assert.ok(rule > 0);
  assert.ok(theirs.includes('--deep') && theirs.includes('--strict'));
  assert.match(theirs[rule] ?? '', /8H6TTBD6T8/);
  assert.deepEqual(aboutApp(), theirs.with(rule, `=identifier "${DEV.id}"`));
  await use(first);
  first.planner.close();
  quit();

  // The ID of the package itself, whatever the code in it says.
  const wrong = { sealId: 'com.tuturuuu.desktop.canary', isWhole: true };
  for (const state of [wrong, { sealId: DEV.id, isWhole: false }]) {
    Object.assign(mac, state);
    // Each of them can be the first to ask.
    const calls: ((app: ReturnType<typeof start>) => Promise<unknown>)[] = [
      ({ habits }) => habits('habits.read'),
      ({ habits }) => habits('home.cards'),
      ({ boards }) => boards('vision.boards'),
      ({ boards }) => boards('vision.addPhoto', { bytes: new Uint8Array(9) }),
      ({ home }) => home('home.layout'),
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
      // What refuses the storage refuses the cards of Home with it.
      assert.equal(app.homeReads(), 0);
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
    'pomodoro-1a',
    'Habits-1A',
    'habit\u017f-1a',
    'Vision Board',
    'VISION BOARD',
    'vi\u017fion board',
    'Vision Board.deleting',
    'home-layout-1a',
    'Home-Layout-1A',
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

test('a link anywhere in it closes the planner, Habits and the boards', async (t) => {
  const { appData, folder } = aDev(t);
  const first = start(t, folder);
  await use(first);
  first.planner.close();
  quit();
  // The same storage in another app, so a link would lead to a planner that
  // opens with this very key.
  const other = join(appData, 'Tuturuuu Canary');
  fs.cpSync(folder, other, { recursive: true });
  const before = snapshot(other);
  const all = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter(
    (name) => /^(?:This Mac|Vision Board|habits-|home-layout-)/.test(name)
  );
  assert.ok(all.some((name) => name.endsWith('mac.db')));
  assert.ok(all.some((name) => name.startsWith('habits-')));
  assert.ok(all.some((name) => /^Vision Board.*mac\.db$/.test(name)));
  assert.ok(all.some((name) => name.startsWith('home-layout-')));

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
    // Its boards stay open meanwhile.
    assert.ok((await early.boards('vision.boards')).ok, name);
    renameSync(path, aside);
    link(join(other, name));
    const late = start(t, folder);
    const done = watchFiles(t, folder);
    for (const app of [early, late]) {
      const { planner, habits, boards, home, rules } = app;
      const { is } = await planner.situation();
      assert.notEqual(is, 'ready', name);
      await assert.rejects(planner.storeToWrite(), name);
      assert.equal(planner.store, null);
      assert.equal((await habits('habits.read')).ok, false, name);
      assert.equal((await habits('home.cards')).ok, false, name);
      assert.equal(app.homeReads(), 0);
      assert.equal((await home('home.layout')).ok, false, name);
      assert.equal((await boards('vision.boards')).ok, false, name);
      const fields = { title: 'x', content: textOf() };
      const add = await boards('vision.add', { id: uuid(2), fields });
      assert.equal(add.ok, false, name);
      const places = rules.places(join(folder, 'Vision Board'), VISION);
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
    quit();
  }
  assert.deepEqual(snapshot(other), before);
  assert.deepEqual(keychainUses, []);

  // The folder of the app itself, too.
  renameSync(folder, `${folder} old`);
  symlinkSync(other, folder);
  const { rules, habits, boards, home } = start(t, folder);
  assert.equal(await rules.refused(), 'signature');
  assert.equal((await boards('vision.boards')).ok, false);
  assert.equal((await habits('habits.read')).ok, false);
  assert.equal((await home('home.layout')).ok, false);
  assert.deepEqual(snapshot(other), before);
});

test('in another folder Dev never falls back to the Keychain', async (t) => {
  const { appData, paths } = aDev(t);
  const other = join(appData, 'Tuturuuu Canary');
  mkdirSync(other);
  writeFileSync(join(other, 'habits-x'), 'not Dev');
  const before = snapshot(other);
  paths.userData = other;
  const { rules, planner, habits, boards, home } = start(t, other);
  assert.deepEqual(await planner.situation(), {
    is: 'closed',
    why: 'signature',
  });
  assert.equal((await boards('vision.boards')).ok, false);
  await assert.rejects(planner.storeToWrite());
  assert.equal((await habits('habits.read')).ok, false);
  assert.equal((await home('home.layout')).ok, false);
  await assert.rejects(
    rules.keychain.encryptStringAsync('x'),
    /storage of Dev/
  );
  assert.deepEqual(keychainUses, []);
  assert.deepEqual(snapshot(other), before);
});

test('every other app keeps the check and the Keychain', async (t) => {
  const { folder } = aDev(t);
  const { rules, planner, habits, boards } = start(t, folder, others);
  assert.equal(await rules.refused(), 'signature');
  assert.match(mac.programs.at(-1)?.join(' ') ?? '', /8H6TTBD6T8/);
  assert.deepEqual(await planner.situation(), {
    is: 'closed',
    why: 'signature',
  });
  assert.deepEqual(await boards('vision.state'), {
    ok: true,
    value: { is: 'closed' },
  });
  assert.equal(rules.keychain, usual.keychain);
  const { value } = await habits('habits.read');
  const action = { type: 'create', name: 'Read', kind: 'check', goal: 1 };
  await habits('habits.change', { revision: value.revision, action });
  assert.deepEqual(keychainUses, ['encrypt']);
  assert.equal(existsSync(join(folder, 'dev-planner-key')), false);
});

test('what was made before Dev was signed opens after it', async (t) => {
  const { folder } = aDev(t);
  const unsigned = start(t, folder);
  await use(unsigned);
  unsigned.planner.close();
  quit();
  const key = fs.readFileSync(join(folder, 'dev-planner-key'));

  mac.signedAs = 'Apple Development';
  const signed = start(t, folder);
  assert.equal(await signed.rules.refused(), null);
  assert.deepEqual(await signed.planner.situation(), { is: 'ready' });
  const seen = await signed.boards('vision.boards');
  assert.match(JSON.stringify(seen), /"My board"/);
  const fields = { title: 'My second board', content: textOf(goal(2)) };
  const add = await signed.boards('vision.add', { id: uuid(2), fields });
  assert.ok(add.ok);
  signed.planner.close();
  quit();
  const again = await start(t, folder).boards('vision.boards');
  assert.match(JSON.stringify(again), /"My second board"/);
  assert.deepEqual(fs.readFileSync(join(folder, 'dev-planner-key')), key);
  assert.deepEqual(keychainUses, []);
});

test('no other app ever turns to the key of Dev for its boards', async (t) => {
  const { appData, paths } = aDev(t);
  // Signed as a release, so the usual rules open. Only the Keychain is left.
  mac.signedAs = 'Developer ID';
  // The rule of Canary names itself and its engine.
  mac.alsoSealed = [
    'com.tuturuuu.desktop.canary',
    'com.tuturuuu.desktop.canary.engine',
  ];
  const board = { id: uuid(1), fields: { title: 'x', content: textOf() } };
  for (const data of ['Canary', 'Nightly', 'Desktop']) {
    const folder = join(appData, `Tuturuuu ${data}`);
    mkdirSync(folder);
    paths.userData = folder;
    const key = join(folder, 'dev-planner-key');
    for (const isThere of [false, true]) {
      if (isThere) writeFileSync(key, Buffer.alloc(32, 7), { mode: 0o600 });
      keychainUses.length = 0;
      const { boards, rules } = start(t, folder, others);
      assert.equal(await rules.refused(), null);
      // The Keychain of this test says no, and nothing takes its place.
      assert.equal((await boards('vision.add', board)).ok, false, data);
      assert.deepEqual(keychainUses, ['encrypt'], data);
      assert.equal(existsSync(key), isThere, data);
    }
    // Not even if the file of Dev were in there by mistake.
    keychainUses.length = 0;
    rmSync(key);
    const { boards, rules } = start(t, folder);
    assert.equal(await rules.refused(), 'signature');
    assert.equal((await boards('vision.add', board)).ok, false, data);
    assert.equal(existsSync(key), false, data);
    assert.deepEqual(keychainUses, [], data);
  }
});

test('Dev refuses live planner access if storage becomes shared', async (t) => {
  const { folder, appData } = aDev(t);
  const session = start(t, folder);
  await use(session);
  const { planner } = session;
  const retained = await planner.storeToWrite();
  const list = retained.lists()[0]!.id;
  const { storeTable } = await import('../src/main/pages/own-calls.ts');
  const table = storeTable(planner);
  const read = () => table.run('lists', {}, () => true, {} as never);
  assert.equal((await read()).ok, true);
  const foreign = join(appData, 'other');
  mkdirSync(foreign);
  const link = join(folder, 'This Mac', 'shared');
  symlinkSync(foreign, link);
  assert.equal((await planner.situation()).is, 'closed');
  assert.equal((await read()).ok, false);
  assert.equal(planner.store, null);
  assert.throws(() => retained.lists());
  assert.throws(() => retained.add('task', task(list, 'must not save')));
  await assert.rejects(planner.storeToWrite());
  assert.throws(() => planner.exportText());
  assert.equal(await planner.earlier(), null);
  assert.deepEqual(readdirSync(foreign), []);
  planner.close();
});

test('a retained Dev place rechecks storage before a daily copy', async (t) => {
  const { folder, appData } = aDev(t);
  const session = start(t, folder);
  await use(session);
  const place = session.rules.places(session.planner.root).which();
  assert.equal(place.state, 'use');
  const db = session.planner.store!.db;
  symlinkSync(appData, join(folder, 'habits-shared'));
  assert.throws(
    () => place.place.copy(db, Buffer.alloc(32), 'daily'),
    /storage of Dev/
  );
});

test('Dev checks an import at its boundaries, not once for every task', async (t) => {
  const { folder, appData } = aDev(t);
  const { planner, places } = start(t, folder);
  const check = places.checkAccess!;
  let calls = 0;
  Object.assign(places, {
    checkAccess: () => {
      calls++;
      check();
    },
  });
  const target = await planner.storeToWrite();
  const { store } = await (await aMac(t)).begin();
  const list = store.lists()[0]!.id;
  for (let i = 0; i < 300; i++) store.add('task', task(list, String(i)));
  const path = join(appData, 'example.jsonl');
  const { exportText } = await import('../src/main/this-mac/export.ts');
  const { readExport } = await import('../src/main/this-mac/import.ts');
  writeFileSync(path, exportText(store.db, new Date()));
  const file = readExport(path);
  const choices = { broughtBack: true, copies: true };
  const before = target.used().entries;
  const link = join(folder, 'habits-shared');
  symlinkSync(appData, link);
  assert.throws(() => planner.countImport(file, choices));
  await assert.rejects(planner.import(file, choices));
  rmSync(link);
  assert.equal(target.used().entries, before);
  calls = 0;
  planner.countImport(file, choices);
  await planner.import(file, choices);
  assert.ok(calls > 0 && calls < 12, String(calls));
  assert.ok(target.used().entries >= before + 300);
});

test('a retained board store refuses access after storage changes and still closes', async (t) => {
  const { folder, appData } = aDev(t);
  const { rules } = start(t, folder);
  const { Vision } = await import('../src/main/vision/vision.ts');
  const vision = new Vision({
    places: rules.places(join(folder, 'Vision Board'), VISION),
    keychain: rules.keychain,
    now: () => new Date(),
    refused: rules.refused,
    copyFailed: (e) => assert.fail(String(e)),
  });
  t.after(() => vision.close());
  const store = await vision.storeToWrite(() => {});
  const boards = store.boards.bind(store);
  assert.deepEqual(boards(), []);
  symlinkSync(appData, join(folder, 'Vision Board', 'shared'));
  assert.throws(boards);
  assert.throws(() => store.trash());
  assert.doesNotThrow(() => vision.close());
});

for (const kind of ['planner', 'board']) {
  test(`a refused daily copy cancels the first ${kind} edit of the day`, async (t) => {
    const { folder, appData } = aDev(t);
    const rules = plannerRules(usual);
    const link = join(folder, 'habits-shared');
    let refuse = false;
    let warnings = 0;
    const common = {
      keychain: rules.keychain,
      refused: rules.refused,
      copyFailed: () => {
        warnings++;
      },
      now: () => {
        if (refuse && !existsSync(link)) symlinkSync(appData, link);
        return new Date(2026, 11, refuse ? 30 : 29);
      },
    };
    const { Vision } = await import('../src/main/vision/vision.ts');
    const open = async () => {
      if (kind === 'planner') {
        const planner = new ThisMac({
          ...common,
          places: rules.places(join(folder, 'This Mac')),
          names: NAMES,
          letGo() {},
        });
        t.after(() => planner.close());
        const store = await planner.storeToWrite();
        const list = store.lists()[0]!.id;
        const add = store.add.bind(store);
        return {
          edit: (n: number) => add('task', task(list, String(n))),
          count: () => store.used().entries,
          days: () => store.daysUsed(),
          close: () => planner.close(),
        };
      }
      const vision = new Vision({
        ...common,
        places: rules.places(join(folder, 'Vision Board'), VISION),
      });
      t.after(() => vision.close());
      const store = await vision.storeToWrite(() => {});
      const add = store.add.bind(store);
      return {
        edit: (n: number) =>
          add(uuid(n), { title: String(n), content: textOf() }),
        count: () => store.boards().length,
        days: undefined,
        close: () => vision.close(),
      };
    };
    const first = await open();
    first.edit(1);
    const count = first.count();
    refuse = true;
    assert.throws(() => first.edit(2), /storage of Dev/);
    first.close();
    assert.equal(warnings, 0);
    refuse = false;
    rmSync(link);
    const reopened = await open();
    assert.equal(reopened.count(), count);
    if (reopened.days) assert.equal(reopened.days(), 1);
  });
}

test('a search checks storage before reading the next batch after a yield', async (t) => {
  const { folder, appData } = aDev(t);
  const { planner } = start(t, folder);
  const store = await planner.storeToWrite();
  const list = store.lists()[0]!.id;
  for (let i = 0; i < 101; i++) store.add('task', task(list, String(i)));
  const { search } = await import('../src/main/this-mac/search.ts');
  const statement = store.db.prepare('SELECT 1');
  const reads = t.mock.method(Object.getPrototypeOf(statement), 'all');
  let clock = 0;
  t.mock.method(performance, 'now', () => (clock += 10));
  let changed = false;
  await assert.rejects(
    search(store, 'unmatched', 'task', 'tasks', () => {
      if (!changed) symlinkSync(appData, join(folder, 'habits-shared'));
      changed = true;
      return true;
    }),
    /storage of Dev/
  );
  assert.ok(changed);
  assert.equal(
    reads.mock.calls.filter(
      ({ arguments: args }: { arguments: unknown[] }) =>
        args.length === 1 && typeof args[0] === 'string'
    ).length,
    1
  );
});
