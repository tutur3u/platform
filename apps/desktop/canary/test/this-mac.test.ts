import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  readdirSync,
  renameSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { exportText, saveExport } from '../src/main/this-mac/export.ts';
import { type Refusal, refusal, run } from '../src/main/this-mac/gate.ts';
import { BadFile, readExport } from '../src/main/this-mac/import.ts';
import { KeychainRefused } from '../src/main/this-mac/keys.ts';
import { MOST, type Store, StoreFull } from '../src/main/this-mac/store.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { aMac, NAMES, note, task, temporary } from './this-mac-help.ts';

async function anApp(t: TestContext) {
  const mac = await aMac(t);
  let refused: Refusal | null = null;
  /** How often the start was checked, and how long that takes. */
  const check = { asked: 0, ms: 0 };
  /** What was open each time a place was about to go, or was gone. */
  const letGo: (Store | null)[] = [];
  const start = () => {
    const app = new ThisMac({
      places: mac.places,
      keychain: mac.chain.keychain,
      now: () => mac.clock.now,
      names: NAMES,
      refused: async () => {
        check.asked += 1;
        await new Promise((resolve) => setTimeout(resolve, check.ms));
        return refused;
      },
      copyFailed: (error) => mac.warnings.push(error),
      letGo: () => letGo.push(app.store),
    });
    t.after(() => app.close());
    return app;
  };
  const refuse = (why: Refusal | null) => {
    refused = why;
  };
  return { ...mac, check, letGo, start, refuse };
}
const add = async (app: ThisMac, name: string) => {
  const store = await app.storeToWrite();
  return store.add('task', task(store.lists()[0]?.id ?? '', name));
};
const names = ({ store }: ThisMac) =>
  store?.lists().flatMap(({ id }) => store.tasks(id).map(({ name }) => name));

test('looking around leaves nothing behind; the first entry makes the place', async (t) => {
  const mac = await anApp(t);
  const app = mac.start();
  assert.deepEqual(await app.situation(), { is: 'ready' });
  assert.equal(app.store, null);
  assert.equal(existsSync(mac.root), false);
  // Both at once, as from two quick clicks.
  await Promise.all([add(app, 'One'), add(app, 'Two')]);
  assert.equal(mac.places.withData().length, 1);
  app.close();
  const again = mac.start();
  assert.deepEqual(await again.situation(), { is: 'ready' });
  assert.deepEqual(names(again), ['One', 'Two']);
});

test('all who ask while the start is checked get the one planner', async (t) => {
  const mac = await anApp(t);
  const first = mac.start();
  await add(first, 'One');
  first.close();
  mac.check.ms = 30;
  // As at every normal start: the menu, the window and each part of the page.
  for (const name of ['Two', 'Three']) {
    mac.check.asked = 0;
    const app = mac.start();
    const asked = [app.situation(), app.situation(), app.situation()];
    await new Promise((resolve) => setTimeout(resolve, 10));
    asked.push(app.situation(), app.situation());
    for (const found of await Promise.all(asked))
      assert.deepEqual(found, { is: 'ready' });
    assert.deepEqual(await app.situation(), { is: 'ready' });
    assert.equal(mac.check.asked, 1);
    await add(app, name);
    app.close();
  }
  mac.check.asked = 0;
  const last = mac.start();
  await last.situation();
  assert.deepEqual(names(last), ['One', 'Two', 'Three']);
  // A new look at the disk judges the start of the app no second time.
  last.close();
  assert.deepEqual(await last.situation(), { is: 'ready' });
  assert.equal(mac.check.asked, 1);
});

test('a look that still runs never undoes what the person chose', async (t) => {
  const mac = await anApp(t);
  const app = mac.start();
  await add(app, 'Old');
  const [old] = mac.places.withData();
  await app.startNew();
  await add(app, 'New');
  app.close();
  mac.check.ms = 20;
  /** The choice comes while the first look waits for the check. */
  const during = async (choose: (app: ThisMac) => Promise<unknown>) => {
    const started = mac.start();
    const early = started.situation();
    const [, last] = await Promise.all([
      choose(started),
      new Promise((resolve) => setTimeout(resolve, 5)).then(() =>
        started.situation()
      ),
    ]);
    assert.deepEqual(await early, { is: 'ready' });
    assert.deepEqual(last, { is: 'ready' });
    assert.deepEqual(await started.situation(), { is: 'ready' });
    return started;
  };
  let started = await during((one) => one.openOther(old?.id ?? ''));
  assert.deepEqual(names(started), ['Old']);
  started.close();

  started = await during((one) => one.startNew());
  assert.equal(started.store, null);
  // Two choices at once: the last one counts, and nothing stays locked.
  await Promise.all([
    started.openOther(old?.id ?? ''),
    add(started, 'Later'),
    started.startNew(),
  ]);
  assert.equal(started.store, null);
  started.close();
  started = mac.start();
  await started.situation();
  assert.deepEqual(names(started), ['Old', 'Later']);
  started.close();

  started = await during((one) => one.deleteAll());
  assert.equal(started.store, null);
  assert.equal(existsSync(mac.root), false);
});

test('an app that quits while it looks opens nothing any more', async (t) => {
  const mac = await anApp(t);
  const first = mac.start();
  await add(first, 'One');
  first.close();
  mac.check.ms = 10;
  const app = mac.start();
  const looking = app.situation();
  app.close();
  await looking;
  assert.equal(app.store, null);
  assert.equal(app.current(), null);
});

test('a database that opened but could not be used is let go', async (t) => {
  const mac = await anApp(t);
  const first = mac.start();
  await add(first, 'One');
  mac.nextDay();
  await add(first, 'Two');
  first.close();
  const { now } = mac.clock;
  // The first thing the store writes is the date. Here it can't.
  Object.defineProperty(mac.clock, 'now', {
    configurable: true,
    get: () => {
      throw new Error('disk full');
    },
  });
  const app = mac.start();
  assert.equal((await app.situation()).is, 'unchecked');
  Object.defineProperty(mac.clock, 'now', { value: now, writable: true });
  const second = mac.start();
  assert.deepEqual(await second.situation(), { is: 'ready' });
  assert.deepEqual(names(second), ['One', 'Two']);
  second.close();
  // The way back to a copy works from there too, and the copy stays usable.
  const [copy] = (await app.earlier()) ?? [];
  assert.ok(copy);
  assert.deepEqual(await app.goBack(copy), { is: 'ready' });
  await add(app, 'Three');
  assert.deepEqual(names(app), ['One', 'Three']);
});

test('a new planner never takes the key of one whose file is missing', async (t) => {
  const mac = await anApp(t);
  const first = mac.start();
  // Its first day, so there is no copy yet.
  await add(first, 'One');
  const [old] = mac.places.withData();
  first.close();
  const file = join(mac.root, 'places', old?.id ?? '', 'mac.db');
  const trash = join(temporary(t), 'mac.db');
  renameSync(file, trash);

  const app = mac.start();
  assert.deepEqual(await app.situation(), { is: 'gone', others: [] });
  await app.startNew();
  await add(app, 'Two');
  assert.notEqual(app.current()?.id, old?.id);
  renameSync(trash, file);
  assert.deepEqual(await app.openOther(old?.id ?? ''), { is: 'ready' });
  assert.deepEqual(names(app), ['One']);
});

test('a refused Keychain saves nothing and says so; the text is not lost', async (t) => {
  const mac = await anApp(t);
  const app = mac.start();
  mac.chain.refuse();
  await assert.rejects(add(app, 'One'), KeychainRefused);
  assert.equal(app.store, null);
  mac.chain.allow();
  await add(app, 'One');
  app.close();
  mac.chain.refuse();
  const locked = mac.start();
  assert.deepEqual(await locked.situation(), { is: 'key-refused', others: [] });
  await assert.rejects(add(locked, 'x'), { message: 'The store is not open' });
});

test('a new place beside a locked one, and the way back to it', async (t) => {
  const mac = await anApp(t);
  const first = mac.start();
  await add(first, 'Old entry');
  first.close();
  mac.chain.replace();

  const app = mac.start();
  assert.equal((await app.situation()).is, 'key-foreign');
  assert.deepEqual(await app.startNew(), { is: 'ready' });
  // Nothing exists yet, so a restart asks again.
  const [old] = mac.places.withData();
  assert.equal((await mac.start().situation()).is, 'key-foreign');
  await add(app, 'New entry');
  assert.deepEqual(names(app), ['New entry']);
  assert.equal(mac.places.withData().length, 2);
  app.close();

  const later = mac.start();
  await later.situation();
  assert.deepEqual(
    later.others().map(({ id }) => id),
    [old?.id]
  );
  // It still can't be opened, but it is all there and says why.
  const back = await later.openOther(old?.id ?? '');
  assert.equal(back.is, 'key-foreign');
  assert.ok('others' in back && back.others.length === 1);
});

test('a damaged file offers its copies, and going back works', async (t) => {
  const mac = await anApp(t);
  const app = mac.start();
  await add(app, 'One');
  mac.nextDay();
  await add(app, 'Two');
  app.close();
  const [place] = mac.places.withData();
  truncateSync(join(mac.root, 'places', place?.id ?? '', 'mac.db'), 0);

  const damaged = mac.start();
  const found = await damaged.situation();
  assert.ok(found.is === 'damaged');
  assert.equal(damaged.store, null);
  const [newest] = found.earlier;
  assert.ok(newest);
  assert.deepEqual(await damaged.goBack(newest), { is: 'ready' });
  assert.deepEqual(names(damaged), ['One']);

  // From a healthy one, too, and the state before is offered next.
  await add(damaged, 'Three');
  const [last] = (await damaged.earlier()) ?? [];
  assert.ok(last);
  await damaged.goBack(last);
  assert.ok(
    ((await damaged.earlier()) ?? []).some(({ entries }) => entries === 2)
  );
});

test('a file that cannot be read still leaves the way back to a copy', async (t) => {
  if (process.getuid?.() === 0) return t.skip('root can read everything');
  const mac = await anApp(t);
  const app = mac.start();
  await add(app, 'One');
  for (const name of ['Two', 'Three']) {
    mac.nextDay();
    await add(app, name);
  }
  app.close();
  const [place] = mac.places.withData();
  const folder = join(mac.root, 'places', place?.id ?? '');
  chmodSync(join(folder, 'mac.db'), 0o000);
  const [first = '', second = ''] = readdirSync(join(folder, 'copies'));
  chmodSync(join(folder, 'copies', second), 0o000);

  const stuck = mac.start();
  // The page itself offers nothing: the trouble may pass.
  assert.deepEqual(await stuck.situation(), { is: 'unchecked', others: [] });
  // One copy that can't be read does not hide the other.
  const [copy, ...more] = (await stuck.earlier()) ?? [];
  assert.equal(copy?.number, Number(first.slice(0, 8)));
  assert.deepEqual(more, []);
  assert.deepEqual(await stuck.goBack(copy), { is: 'ready' });
  assert.deepEqual(names(stuck), ['One']);
  // What could not be read is kept.
  const [aside = ''] = readdirSync(join(folder, 'aside'));
  assert.ok(existsSync(join(folder, 'aside', aside, 'mac.db')));
});

test('the store stays closed where it may not open', async (t) => {
  const mac = await anApp(t);
  const app = mac.start();
  await add(app, 'One');
  app.close();
  for (const why of ['source', 'arguments', 'signature', 'slow'] as const) {
    mac.refuse(why);
    const closed = mac.start();
    assert.deepEqual(await closed.situation(), { is: 'closed', why });
    assert.equal(closed.store, null);
    await assert.rejects(add(closed, 'x'));
    await assert.rejects(closed.startNew());
    await assert.rejects(closed.deleteAll());
  }
  mac.refuse(null);
  assert.deepEqual(await mac.start().situation(), { is: 'ready' });
});

test('an import that does not fit leaves a new Mac without a planner', async (t) => {
  const mac = await anApp(t);
  const app = mac.start();
  await add(app, 'Rice');
  const path = join(temporary(t), 'copy.jsonl');
  saveExport(path, app.exportText());
  const file = readExport(path);
  await app.deleteAll();
  const { entries } = MOST;
  t.after(() => Object.assign(MOST, { entries }));
  MOST.entries = 0;
  const choices = { copies: true, broughtBack: true };
  await assert.rejects(app.import(file, choices), StoreFull);
  assert.deepEqual(await app.situation(), { is: 'ready' });
  assert.equal(app.store, null);
  assert.deepEqual(mac.places.which(), { state: 'first' });
});

test('an import into a new Mac, and deleting everything', async (t) => {
  const mac = await anApp(t);
  const app = mac.start();
  await add(app, 'One');
  const path = join(temporary(t), 'x.jsonl');
  assert.ok(app.store);
  saveExport(path, exportText(app.store.db, new Date()));
  assert.deepEqual(await app.deleteAll(), { is: 'ready' });
  assert.equal(existsSync(mac.root), false);

  const choices = { broughtBack: true, copies: true };
  const file = readExport(path);
  const counts = await app.countImport(file, choices);
  assert.equal(counts.added, 1);
  assert.deepEqual(await app.import(file, choices), counts);
  assert.deepEqual(names(app), ['One']);
  // Into a place with entries: a copy is made first.
  mac.nextDay();
  await app.import(file, choices);
  assert.ok(((await app.earlier())?.length ?? 0) >= 2);
  rmSync(path);
});

test('every way out of a planner is announced before and after it', async (t) => {
  const mac = await anApp(t);
  const app = mac.start();
  await add(app, 'One');
  const path = join(temporary(t), 'x.jsonl');
  assert.ok(app.store);
  saveExport(path, exportText(app.store.db, new Date()));
  const [old] = mac.places.withData();
  const choices = { broughtBack: true, copies: true };
  // A look, an entry and an import into this one leave it open.
  await app.situation();
  await add(app, 'Two');
  await app.import(readExport(path), choices);
  assert.deepEqual(mac.letGo, []);

  const ways: (() => Promise<unknown>)[] = [
    () => app.startNew(),
    () => app.openOther(old?.id ?? ''),
    () => app.importNew(readExport(path), choices),
    async () => {
      mac.nextDay();
      await app.import(readExport(path), choices);
      const [copy] = (await app.earlier()) ?? [];
      assert.ok(copy);
      assert.equal(mac.letGo.length, 6);
      await app.goBack(copy);
    },
    () => app.deleteAll(),
  ];
  for (const [before, way] of ways.entries()) {
    const { store } = app;
    await way();
    // Nothing of it can be read any more the second time.
    assert.deepEqual(mac.letGo.slice(before * 2), [store, null]);
  }
});

test('an import with the first note keeps the file of the older format', async (t) => {
  const mac = await anApp(t);
  const app = mac.start();
  await add(app, 'Rice');
  app.store?.add('note', note('Phở'));
  const path = join(temporary(t), 'x.jsonl');
  saveExport(path, app.exportText());
  const file = readExport(path);
  await app.deleteAll();

  await add(app, 'Tea');
  const choices = { broughtBack: true, copies: true };
  const kinds = () =>
    readdirSync(mac.root, { recursive: true, encoding: 'utf8' })
      .map((name) => /copies[\\/]\d+-(\w+)\.db$/.exec(name)?.[1])
      .filter(Boolean);
  await app.import(file, choices);
  assert.ok(kinds().includes('format'));
  assert.ok(!kinds().includes('before'));
  // The table is there now, so the next one is an ordinary import.
  await app.import(file, choices);
  assert.ok(kinds().includes('before'));
});

const onlyMac = { skip: process.platform !== 'darwin' };
const inside = 'Tuturuuu (Nightly).app/Contents/MacOS/Tuturuuu (Nightly)';
/** The answer for a process with this line. The real `ps` reads it. */
function answerFor(t: TestContext, line: string, execPath: string) {
  const sleeping = spawn('/bin/sleep', ['60'], { argv0: line });
  t.after(() => sleeping.kill());
  const given = { isPackaged: true, execPath, pid: sleeping.pid ?? 0 };
  const ask = async (file: string, args: string[]) => {
    if (file !== '/bin/ps') return '';
    const read = await run(file, args);
    // The seconds are no part of the case.
    return read.replace(/ 60\n$/, '\n');
  };
  return refusal({ ...given, platform: 'darwin', env: {} }, ask);
}

test('a path with Vietnamese letters opens the store', onlyMac, async (t) => {
  const path = `/Users/x/Ứng dụng của tôi/${inside}`;
  const answer = (line: string, own: string) => answerFor(t, line, own);
  // Both ways to write the letters name the same folder.
  for (const line of [path.normalize('NFC'), path.normalize('NFD')])
    for (const own of [path.normalize('NFC'), path.normalize('NFD')])
      assert.equal(await answer(line, own), null);
  // A foreign start stays one, also with these letters.
  for (const line of [
    `${path} --remote-debugging-port=0`,
    `${path} -remote-debugging-port=0`,
    `${path} Ứ`,
    `${path} `,
    path.replace('Ứng', 'Ưng'),
    path.replace('Ứng', 'Ung'),
    path.replace('tôi', 'toi'),
  ])
    assert.equal(await answer(line, path), 'arguments', line);
  const hidden = `/tmp/Ứ --remote-debugging-port=9222 /${inside}`;
  for (const own of [hidden.normalize('NFC'), hidden.normalize('NFD')])
    assert.equal(await answer(own, own), 'arguments');
});

test('a path with one of two signs is refused', onlyMac, async (t) => {
  for (const folder of ['/Applications', '/Users/x/Apps - old', '/tmp/a_b~1']) {
    const path = `${folder}/${inside}`;
    assert.equal(await answerFor(t, path, path), null, folder);
  }
  for (const folder of ['/Users/x/A^B', '/Users/x/A\\B', '/tmp/Ứng ^ dụng']) {
    const path = `${folder}/${inside}`;
    assert.equal(await answerFor(t, path, path), 'arguments', folder);
    // Also where the system writes the path just as it is.
    const given = { isPackaged: true, execPath: path, pid: 7, env: {} };
    const same = async () => `${path}\n`;
    const answer = await refusal({ ...given, platform: 'darwin' }, same);
    assert.equal(answer, 'arguments', folder);
  }
});

test('only the released app without any argument may open the store', async () => {
  const execPath =
    '/Applications/Tuturuuu (Nightly).app/Contents/MacOS/Tuturuuu (Nightly)';
  const asked: string[][] = [];
  // What a start from the Finder has, and names that only look alike.
  const env = { PATH: '/usr/bin', HOME: '/Users/x', MY_NODE_X: '', NODES: '' };
  const answer = (args: string, wrong: object | null = null, more = {}) =>
    refusal(
      {
        isPackaged: true,
        execPath,
        pid: 7,
        platform: 'darwin',
        env: { ...env, ...more },
      },
      async (file, given) => {
        asked.push([file, ...given]);
        if (file === '/bin/ps') return `${args}\n`;
        if (wrong) throw Object.assign(new Error('not signed'), wrong);
        return '';
      }
    );
  assert.equal(await answer(execPath), null);
  assert.equal(await answer(execPath, { code: 3, killed: false }), 'signature');
  // The time limit ended the check, which says nothing about the app.
  assert.equal(await answer(execPath, { code: null, killed: true }), 'slow');
  const [ps, codesign] = asked;
  assert.deepEqual(ps, ['/bin/ps', '-ww', '-o', 'args=', '-p', '7']);
  assert.equal(codesign?.at(-1), '/Applications/Tuturuuu (Nightly).app');
  assert.match(codesign?.at(-2) ?? '', /^=anchor apple generic .*8H6TTBD6T8"$/);
  for (const more of [
    ' ',
    ' --remote-debugging-port=0',
    ' -remote-debugging-port=0',
    '  --remote-debugging-pipe',
    ' --user-data-dir=/tmp/x',
    ' --use-mock-keychain',
    ' com.tuturuuu.desktop.nightly://open/tasks',
    '\n',
  ])
    assert.equal(await answer(execPath + more), 'arguments', more);
  for (const name of [
    'NODE_COMPILE_CACHE',
    'NODE_OPTIONS',
    'ELECTRON_RUN_AS_NODE',
    'DYLD_INSERT_LIBRARIES',
  ])
    assert.equal(await answer(execPath, null, { [name]: '' }), 'arguments');
  assert.equal(await answer(''), 'arguments');
  assert.equal(await answer(`/tmp/x --remote-debugging-port=0`), 'arguments');

  // Started in pieces from folders with these names, the system's line is the
  // same as the path, although the app was given a switch.
  const inside = 'Tuturuuu (Nightly).app/Contents/MacOS/Tuturuuu (Nightly)';
  for (const [folder, why] of [
    ['/tmp/x --remote-debugging-port=9222 ', 'arguments'],
    ['/tmp/x -remote-debugging-port=9222 ', 'arguments'],
    ['/tmp/x \v--remote-debugging-pipe ', 'arguments'],
    ['/Users/an-other/My Apps', null],
    ['/Users/another/My Apps - old', null],
  ] as const) {
    const path = `${folder}/${inside}`;
    const same = async (file: string) =>
      file === '/bin/ps' ? `${path}\n` : '';
    const given = { isPackaged: true, execPath: path, pid: 7, env };
    assert.equal(await refusal({ ...given, platform: 'darwin' }, same), why);
  }

  const from = { execPath, pid: 7, env };
  const never = async () => assert.fail('nothing is asked');
  for (const given of [
    { ...from, isPackaged: false, platform: 'darwin' },
    { ...from, isPackaged: true, platform: 'linux' },
  ])
    assert.equal(await refusal(given, never), 'source');
  const broken = async () => Promise.reject(new Error('no answer'));
  assert.equal(
    await refusal({ ...from, isPackaged: true, platform: 'darwin' }, broken),
    'arguments'
  );
});

test('an export that is too large for a new place is whole all the same', async (t) => {
  const mac = await anApp(t);
  const app = mac.start();
  await add(app, 'Rice');
  const path = join(temporary(t), 'export.jsonl');
  writeFileSync(path, app.exportText());
  assert.equal(app.canImport(path), true);
  const { bytes } = MOST;
  t.after(() => {
    MOST.bytes = bytes;
  });
  MOST.bytes = 1;
  assert.equal(app.canImport(path), false);
  // What really is damaged still is.
  writeFileSync(path, app.exportText().replace('"Rice"', '7'));
  assert.throws(
    () => app.canImport(path),
    (error) => error instanceof BadFile && error.why === 'damaged'
  );
});
