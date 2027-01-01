import assert from 'node:assert/strict';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3-multiple-ciphers';
import {
  FORMAT,
  openDatabase,
  setMeta,
} from '../src/main/this-mac/database.ts';
import { moveNew, readWithin } from '../src/main/this-mac/disk.ts';
import { KeychainRefused, newKey, sealKey } from '../src/main/this-mac/keys.ts';
import type { Place } from '../src/main/this-mac/place.ts';
import {
  aMac,
  type Opened,
  snapshot,
  task,
  temporary,
} from './this-mac-help.ts';

const db = (place: Place) => join(place.folder, 'mac.db');
const copies = (place: Place) =>
  readdirSync(join(place.folder, 'copies')).filter((name) =>
    name.endsWith('.db')
  );
const names = (one: {
  store: { lists(): { id: string }[]; tasks(l: string): { name: string }[] };
}) =>
  one.store
    .lists()
    .flatMap((list) => one.store.tasks(list.id))
    .map((row) => row.name);

/** A place with tasks from several days, closed. */
async function used(mac: Opened, days = 3) {
  const { store, key, place } = await mac.begin();
  const [list] = store.lists();
  assert.ok(list);
  store.add('task', task(list.id, 'Secret title 0'));
  for (let day = 1; day < days; day++) {
    mac.nextDay();
    store.add('task', task(list.id, `Secret title ${day}`));
  }
  store.db.close();
  return { place, key, list: list.id };
}

test('nobody can read a title, a name or a key in any file', async (t) => {
  const mac = await aMac(t);
  const { store, key, place } = await mac.begin();
  const [list] = store.lists();
  assert.ok(list);
  store.add('task', task(list.id, 'Secret title'));
  store.add('task', task(list.id, 'Another secret title'));
  // While it is open: the log is there and not yet folded in.
  const files = Object.keys(snapshot(mac.root));
  assert.ok(files.some((name) => name.endsWith('mac.db-wal')));
  assert.ok(files.some((name) => name.endsWith('daily.db')));
  for (const name of files) {
    const path = join(mac.root, name);
    const content = readFileSync(path);
    for (const word of ['ecret title', 'To do', 'SQLite format'])
      assert.equal(content.includes(word), false, `${word} in ${name}`);
    assert.equal(content.includes(key), false, name);
    assert.equal(statSync(path).mode & 0o777, 0o600, name);
  }
  for (const folder of [mac.root, place.folder, join(place.folder, 'copies')])
    assert.equal(statSync(folder).mode & 0o777, 0o700, folder);
});

test('what macOS is asked to keep is really on the disk', async (t) => {
  const { store } = await (await aMac(t)).begin();
  for (const [name, value] of [
    ['synchronous', 2],
    ['fullfsync', 1],
    ['checkpoint_fullfsync', 1],
    ['temp_store', 2],
  ] as const)
    assert.equal(store.db.pragma(name, { simple: true }), value, name);
});

test('a look at a healthy place changes no byte of it', async (t) => {
  const mac = await aMac(t);
  const { place } = await used(mac);
  const before = snapshot(place.folder);
  assert.equal((await mac.look(place)).state, 'good');
  assert.deepEqual(snapshot(place.folder), before);
  assert.equal(existsSync(join(mac.root, 'check')), false);
});

test('an empty, foreign or half-made file is damaged, never a new start', async (t) => {
  const mac = await aMac(t);
  const { place, key } = await used(mac);
  const good = readFileSync(db(place));
  const other = await aMac(t);
  const foreign = (await used(other)).place;

  const cases: Record<string, () => void> = {
    'no bytes at all': () => truncateSync(db(place), 0),
    'cut off': () => truncateSync(db(place), good.length - 4096),
    'one page overwritten': () => {
      const bad = Buffer.from(good);
      bad.fill(7, 4096, 8192);
      writeFileSync(db(place), bad);
    },
    'without tables': () => {
      rmSync(db(place));
      const { store, close } = emptyDatabase(db(place), key);
      store();
      close();
    },
    'from another place, same key': () => {
      const opened = openDatabase(db(place), key);
      setMeta(opened, 'place', foreign.id);
      opened.close();
    },
    'from another place': () => copyFileSync(db(foreign), db(place)),
    missing: () => rmSync(db(place)),
  };
  for (const [name, damage] of Object.entries(cases)) {
    writeFileSync(db(place), good);
    damage();
    const before = snapshot(place.folder);
    const found = await mac.look(place);
    assert.equal(found.state, 'gone', name);
    assert.ok(found.state === 'gone');
    assert.deepEqual(
      found.earlier.map(({ entries }) => entries),
      [2, 1],
      name
    );
    assert.deepEqual(snapshot(place.folder), before, name);
  }
});

function emptyDatabase(path: string, key: Buffer) {
  writeFileSync(path, '');
  const opened = openDatabase(path, key);
  return {
    store: () => opened.exec('CREATE TABLE x (y)'),
    close: () => opened.close(),
  };
}

test('what cannot be checked offers nothing and changes nothing', async (t) => {
  const mac = await aMac(t);
  const { place } = await used(mac);
  if (process.getuid?.() === 0) return t.skip('root can read everything');
  chmodSync(db(place), 0o000);
  const { state } = await mac.look(place);
  chmodSync(db(place), 0o600);
  assert.equal(state, 'unchecked');
  assert.equal((await mac.look(place)).state, 'good');
});

test('damage deep inside the file is found before it is opened', async (t) => {
  const mac = await aMac(t);
  const { store, place } = await mac.begin();
  store.add(
    'task',
    task(store.lists()[0]?.id ?? '', 'Long', {
      description: 'x'.repeat(50_000),
    })
  );
  store.db.close();
  const bytes = readFileSync(db(place));
  // A page of the long text, which nothing reads at the start.
  bytes.fill(7, bytes.length - 4096 * 3, bytes.length - 4096 * 2);
  writeFileSync(db(place), bytes);
  assert.equal((await mac.look(place)).state, 'gone');
});

test('a last check that fails leaves no database open', async (t) => {
  const mac = await aMac(t);
  const { place } = await used(mac);
  const found = await mac.look(place);
  assert.ok(found.state === 'good');
  const { pragma } = Database.prototype;
  const asked: Database.Database[] = [];
  t.mock.method(
    Database.prototype,
    'pragma',
    function (this: Database.Database, ...given: Parameters<typeof pragma>) {
      if (given[0] !== 'integrity_check') return pragma.apply(this, given);
      asked.push(this);
      throw new Error('read error');
    }
  );
  assert.throws(() => place.open(found.key), /read error/);
  assert.deepEqual(
    asked.map(({ open }) => open),
    [false]
  );
});

test('a check that could not be finished says nothing about the file', async (t) => {
  const mac = await aMac(t);
  const { place } = await used(mac);
  const { pragma } = Database.prototype;
  t.mock.method(
    Database.prototype,
    'pragma',
    function (this: Database.Database, ...given: Parameters<typeof pragma>) {
      if (given[0] === 'integrity_check')
        throw Object.assign(new Error('disk full'), { code: 'SQLITE_FULL' });
      return pragma.apply(this, given);
    }
  );
  assert.equal((await mac.look(place)).state, 'unchecked');
  t.mock.restoreAll();
  assert.equal((await mac.look(place)).state, 'good');
  if (process.getuid?.() === 0) return;
  chmodSync(place.folder, 0o000);
  try {
    assert.throws(() => mac.places.which(), { code: 'EACCES' });
  } finally {
    chmodSync(place.folder, 0o700);
  }
});

test('a move never takes the name of another file', (t) => {
  const folder = temporary(t);
  const [a, b] = [join(folder, 'a'), join(folder, 'b')];
  writeFileSync(a, 'a');
  writeFileSync(b, 'b');
  assert.throws(() => moveNew(a, b));
  assert.equal(readFileSync(b, 'utf8'), 'b');
});

test('a file is read whole up to its limit, and not at all above it', (t) => {
  const path = join(temporary(t), 'a');
  writeFileSync(path, 'four');
  assert.equal(readWithin(path, 4)?.toString(), 'four');
  assert.equal(readWithin(path, 3), undefined);
});

test('the number of a copy goes on after its files are gone', async (t) => {
  const mac = await aMac(t);
  const { place, list } = await used(mac, 3);
  for (const name of copies(place)) rmSync(join(place.folder, 'copies', name));
  const { store } = await mac.start(place);
  mac.nextDay();
  store.add('task', task(list, 'After'));
  assert.deepEqual(copies(place), ['00000003-daily.db']);
});

test('a file from a newer app is left alone', async (t) => {
  const mac = await aMac(t);
  const { place, key } = await used(mac);
  const opened = openDatabase(db(place), key);
  setMeta(opened, 'format', FORMAT + 1);
  opened.close();
  const before = snapshot(place.folder);
  assert.equal((await mac.look(place)).state, 'too-new');
  assert.deepEqual(snapshot(place.folder), before);

  // A table that this app doesn't know is reason enough, whatever the number.
  const once = openDatabase(db(place), key);
  setMeta(once, 'format', FORMAT);
  setMeta(once, 'tables', 'from-tomorrow');
  once.close();
  assert.equal((await mac.look(place)).state, 'too-new');

  // Damaged, and the newest copy is from the newer app: older ones would
  // silently lose what was written since.
  const [, newest] = copies(place);
  copyFileSync(db(place), join(place.folder, 'copies', newest ?? ''));
  truncateSync(db(place), 0);
  assert.equal((await mac.look(place)).state, 'too-new');
});

test('the Keychain: refused, foreign, damaged and unknown are told apart', async (t) => {
  const mac = await aMac(t);
  const { place } = await used(mac);
  const keys = ['mac.key', 'copies/mac.key'].map((name) =>
    join(place.folder, name)
  );
  const [first = '', second = ''] = keys;
  const good = readFileSync(first);
  const state = async () => (await mac.look(place)).state;

  mac.chain.refuse();
  assert.equal(await state(), 'key-refused');
  mac.chain.refuse('Something Electron never said before');
  assert.equal(await state(), 'key-refused');
  mac.chain.allow();

  // One damaged or missing file is repaired from the other one.
  writeFileSync(first, 'nonsense');
  assert.equal(await state(), 'good');
  assert.deepEqual(readFileSync(first), good);
  rmSync(second);
  assert.equal(await state(), 'good');
  assert.deepEqual(readFileSync(second), good);

  // One changed byte is damage, not another Keychain.
  const changed = Buffer.from(good);
  changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
  for (const file of keys) writeFileSync(file, changed);
  assert.equal(await state(), 'key-damaged');
  mac.chain.refuse();
  writeFileSync(second, good);
  assert.equal(await state(), 'key-refused');
  mac.chain.allow();

  mac.chain.replace();
  assert.equal(await state(), 'key-foreign');
  assert.deepEqual(readFileSync(second), good);
});

test('a Keychain that does not work makes no place', async (t) => {
  const mac = await aMac(t);
  mac.chain.refuse();
  await assert.rejects(mac.begin(), { message: 'The Keychain did not work' });
  assert.deepEqual(mac.places.which(), { state: 'first' });
  mac.chain.allow();
  await mac.begin();
  assert.equal(mac.places.which().state, 'use');
});

test('a key that does not come back the same is never written', async () => {
  const other = {
    encryptStringAsync: async () => Buffer.from('sealed'),
    decryptStringAsync: async () => ({ result: 'something else' }),
  };
  await assert.rejects(sealKey(newKey(), other), KeychainRefused);
});

test('daily copies: one a day, the newest seven and four of the weekly', async (t) => {
  const mac = await aMac(t);
  const { place } = await used(mac, 40);
  const kinds = copies(place).map((name) => name.slice(9, -3));
  assert.equal(kinds.filter((kind) => kind === 'daily').length, 7);
  assert.equal(kinds.filter((kind) => kind === 'weekly').length, 4);
  assert.equal(kinds.length, 11);
});

test('every copy before a new format stays', async (t) => {
  const mac = await aMac(t);
  const { store, place, key } = await mac.begin();
  store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
  for (let n = 0; n < 5; n++) assert.ok(place.copy(store.db, key, 'format'));
  const kept = copies(place).map((name) => Number(name.slice(0, 8)));
  assert.deepEqual(kept, [1, 2, 3, 4, 5]);
});

test('a copy of an empty planner pushes out no other one', async (t) => {
  const mac = await aMac(t);
  const { place, key, list } = await used(mac, 40);
  const before = copies(place);
  const sums = snapshot(join(place.folder, 'copies'));
  const { store } = await mac.start(place);
  for (const { id } of store.tasks(list)) store.remove('task', id);
  store.emptyTrash();
  assert.equal(store.used().entries, 0);
  const now = copies(place);
  // Only the one before a new format is made without an entry.
  for (const kind of ['daily', 'weekly', 'before'] as const)
    assert.equal(place.copy(store.db, key, kind), false);
  assert.deepEqual(copies(place), now);
  for (let n = 0; n < 9; n++) assert.ok(place.copy(store.db, key, 'format'));
  const after = copies(place);
  assert.equal(after.length, now.length + 9);
  assert.deepEqual(after.slice(0, now.length), now);
  // Those from before the planner was emptied hold what they held.
  const last = snapshot(join(place.folder, 'copies'));
  const still = before.filter((name) => now.includes(name));
  assert.ok(still.length >= 10);
  for (const name of still) assert.equal(last[name], sums[name], name);
  const full = place.earlier(key).filter(({ entries }) => entries > 0);
  assert.equal(full.length, now.length);
});

test('an empty copy is in the menu, and never the way out of damage', async (t) => {
  const mac = await aMac(t);
  const { store, place, key } = await mac.begin();
  assert.ok(place.copy(store.db, key, 'format'));
  const [empty, ...none] = place.earlier(key);
  assert.ok(empty);
  assert.deepEqual([empty.entries, empty.changed, none.length], [0, null, 0]);
  store.db.close();
  const good = readFileSync(db(place));
  truncateSync(db(place), 0);
  let found = await mac.look(place);
  assert.ok(found.state === 'gone');
  assert.deepEqual(found.earlier, []);

  // Beside one that holds something, only that one is offered.
  writeFileSync(db(place), good);
  let open = await mac.start(place);
  open.store.add('task', task(open.store.lists()[0]?.id ?? '', 'Rice'));
  assert.ok(place.copy(open.store.db, key, 'before'));
  for (const { id } of open.store.all('task')) open.store.remove('task', id);
  open.store.emptyTrash();
  assert.ok(place.copy(open.store.db, key, 'format'));
  assert.equal(place.earlier(key)[0]?.entries, 0);
  open.store.db.close();
  const whole = readFileSync(db(place));
  truncateSync(db(place), 0);
  found = await mac.look(place);
  assert.ok(found.state === 'gone');
  assert.ok(found.earlier.length > 0);
  assert.ok(found.earlier.every(({ entries }) => entries === 1));

  // Whoever chose it, and was stopped on the way, still gets it first.
  rmSync(db(place));
  writeFileSync(join(place.folder, 'going-back'), `copy ${empty.number}`);
  found = await mac.look(place);
  assert.ok(found.state === 'gone');
  assert.deepEqual(found.earlier[0], empty);
  assert.equal(found.earlier.filter(({ entries }) => entries === 0).length, 1);
  rmSync(join(place.folder, 'going-back'));

  writeFileSync(db(place), whole);
  open = await mac.start(place);
  place.goBack(empty, key, open.store.db);
  open = await mac.start(place);
  assert.deepEqual([open.store.lists().length, names(open)], [2, []]);
});

test('a second change on the same day makes no second copy', async (t) => {
  const mac = await aMac(t);
  const { store, place } = await mac.begin();
  const [list] = store.lists();
  store.add('task', task(list?.id ?? '', 'First'));
  // The app was opened today, and there was nothing to copy before that.
  assert.deepEqual(copies(place), []);
  store.add('task', task(list?.id ?? '', 'Second'));
  store.add('task', task(list?.id ?? '', 'Third'));
  assert.equal(copies(place).length, 1);
  mac.nextDay();
  store.lists();
  assert.equal(copies(place).length, 1);
  store.add('task', task(list?.id ?? '', 'Fourth'));
  assert.equal(copies(place).length, 2);
  // A clock that is set back must not stop the copies either.
  mac.nextDay(-1);
  store.add('task', task(list?.id ?? '', 'Fifth'));
  assert.equal(copies(place).length, 3);
});

test('a failed copy warns, saves the change and is tried again', async (t) => {
  const mac = await aMac(t);
  const { store, place } = await mac.begin();
  const list = store.lists()[0]?.id ?? '';
  store.add('task', task(list, 'First'));
  const folder = join(place.folder, 'copies');
  const away = join(place.folder, 'elsewhere');
  renameSync(folder, away);
  writeFileSync(folder, 'in the way');
  store.add('task', task(list, 'Second'));
  assert.equal(mac.warnings.length, 1);
  assert.equal(store.tasks(list).length, 2);
  rmSync(folder);
  renameSync(away, folder);
  store.add('task', task(list, 'Third'));
  assert.equal(copies(place).length, 1);
  assert.equal(mac.warnings.length, 1);
});

test('going back keeps the state before, also from a damaged file', async (t) => {
  const mac = await aMac(t);
  const { place, list } = await used(mac, 3);
  const open = await mac.start(place);
  const [newest, oldest] = place.earlier(open.key);
  assert.ok(oldest && newest);
  place.goBack(oldest, open.key, open.store.db);
  let now = await mac.start(place);
  assert.deepEqual(names(now), ['Secret title 0']);

  // The number goes on, although the old database knew a lower one.
  const all = place.earlier(now.key);
  assert.deepEqual(
    all.map(({ from, entries }) => [from, entries]),
    [
      ['aside', 3],
      ['copy', 3],
      ['copy', 2],
      ['copy', 1],
    ]
  );
  // A copy made now is the newest one, and nothing is overwritten.
  now.store.add('task', task(list, 'After'));
  assert.ok((place.earlier(now.key)[0]?.number ?? 0) > (all[0]?.number ?? 0));
  now.store.db.close();

  truncateSync(db(place), 0);
  const found = await mac.look(place);
  assert.ok(found.state === 'gone');
  const three = found.earlier.find((one) => one.entries === 3);
  assert.ok(three);
  place.goBack(three, found.key, null);
  now = await mac.start(place);
  assert.equal(names(now).length, 3);
});

test('a stop at any step of going back loses nothing', async (t) => {
  const mac = await aMac(t);
  const { place } = await used(mac, 3);
  // A log that is not folded in: this is what a stopped app leaves behind.
  const open = await mac.start(place);
  const wal = readFileSync(`${db(place)}-wal`);
  const whole = readFileSync(db(place));
  const chosen = place.earlier(open.key).at(-1);
  assert.ok(chosen);
  open.store.db.close();

  const aside = join(place.folder, 'aside', '00000009');
  const steps: [string, () => void][] = [
    ['the marker', () => writeMarker()],
    ['the database', () => renameSync(db(place), join(aside, 'mac.db'))],
    [
      'the log',
      () => renameSync(`${db(place)}-wal`, join(aside, 'mac.db-wal')),
    ],
    ['the end', () => rmSync(join(aside, 'moving'))],
  ];
  const writeMarker = () => {
    mkdirSync(aside, { recursive: true });
    writeFileSync(
      join(place.folder, 'going-back'),
      `${chosen.from} ${chosen.number}`
    );
    writeFileSync(
      join(aside, 'moving'),
      JSON.stringify({
        moves: [
          ['mac.db', 9],
          ['mac.db-wal', 9],
        ],
      })
    );
  };
  for (let stop = 1; stop <= steps.length; stop++) {
    rmSync(join(place.folder, 'aside'), { recursive: true, force: true });
    writeFileSync(db(place), whole);
    writeFileSync(`${db(place)}-wal`, wal);
    for (const [, step] of steps.slice(0, stop)) step();
    const after = steps[stop - 1]?.[0];
    const found = await mac.look(place);
    assert.ok(found.state === 'gone', after);
    // The old state is complete, and what the person chose comes first.
    assert.deepEqual(readFileSync(join(aside, 'mac.db')), whole, after);
    assert.deepEqual(readFileSync(join(aside, 'mac.db-wal')), wal, after);
    assert.deepEqual(readdirSync(aside), ['mac.db', 'mac.db-wal'], after);
    assert.equal(found.earlier[0]?.number, chosen.number, after);
    assert.equal(existsSync(`${db(place)}-wal`), false, after);
  }
});

test('a move that was stopped never overwrites a file put there by hand', async (t) => {
  const mac = await aMac(t);
  const { place } = await used(mac, 3);
  const aside = join(place.folder, 'aside');
  mkdirSync(join(aside, '00000009'), { recursive: true });
  const first = readFileSync(db(place));
  writeFileSync(join(aside, '00000009', 'mac.db'), first);
  writeFileSync(
    join(aside, '00000009', 'moving'),
    JSON.stringify({
      moves: [
        ['mac.db', 9],
        ['mac.db-wal', 9],
      ],
    })
  );
  // The log may still belong to the first one, the database does not.
  const [older = ''] = copies(place);
  const second = readFileSync(join(place.folder, 'copies', older));
  writeFileSync(db(place), second);
  writeFileSync(`${db(place)}-wal`, 'a log of the first database');

  const found = await mac.look(place);
  assert.ok(found.state === 'gone');
  assert.deepEqual(readdirSync(aside, { recursive: true }).map(String).sort(), [
    '00000009',
    '00000009/mac.db',
    '00000010',
    '00000010/mac.db-wal',
    '00000011',
    '00000011/mac.db',
  ]);
  assert.deepEqual(readFileSync(join(aside, '00000009/mac.db')), first);
  assert.deepEqual(readFileSync(join(aside, '00000011/mac.db')), second);
  assert.deepEqual(
    found.earlier.slice(0, 2).map(({ number, entries }) => [number, entries]),
    [
      [11, 1],
      [9, 3],
    ]
  );
});

test('a log without a database is kept apart', async (t) => {
  const mac = await aMac(t);
  const { place } = await used(mac);
  rmSync(db(place));
  writeFileSync(`${db(place)}-wal`, 'left over');
  assert.equal((await mac.look(place)).state, 'gone');
  assert.equal(existsSync(`${db(place)}-wal`), false);
  const [folder = ''] = readdirSync(join(place.folder, 'aside'));
  assert.equal(
    readFileSync(join(place.folder, 'aside', folder, 'mac.db-wal'), 'utf8'),
    'left over'
  );
});

test('which place: every state leads to the right one or to a question', async (t) => {
  const mac = await aMac(t);
  const which = () => {
    const found = mac.places.which();
    return [
      found.state,
      'place' in found ? found.place.id : null,
      'others' in found ? found.others.map(({ id }) => id).sort() : [],
    ];
  };
  const current = join(mac.root, 'current');
  assert.deepEqual(which(), ['first', null, []]);
  assert.equal(existsSync(mac.root), false);

  // Unfinished: never shown as saved. It stays as it is, and is not used.
  const half = mac.places.fresh();
  mkdirSync(join(half.folder, 'copies'), { recursive: true });
  writeFileSync(join(half.folder, 'mac.key'), 'half');
  writeFileSync(join(half.folder, 'mac.db.partial'), 'half');
  assert.deepEqual(which(), ['first', null, []]);
  const a = (await used(mac)).place;
  assert.notEqual(a.id, half.id);
  assert.equal(readFileSync(join(half.folder, 'mac.key'), 'utf8'), 'half');
  await assert.rejects(
    half.create(mac.chain.keychain, () => {}),
    /not new/
  );
  assert.deepEqual(which(), ['use', a.id, []]);

  // Stopped before the last step of the first use.
  rmSync(current);
  assert.deepEqual(which(), ['use', a.id, []]);
  assert.equal(readFileSync(current, 'utf8'), a.id);
  writeFileSync(current, '../../elsewhere');
  assert.deepEqual(which(), ['use', a.id, []]);

  const b = (await used(mac)).place;
  assert.notEqual(b.id, a.id);
  assert.deepEqual(which(), ['use', b.id, [a.id]]);
  mac.places.use(mac.places.open(a.id));
  assert.deepEqual(which(), ['use', a.id, [b.id]]);
  rmSync(current);
  assert.deepEqual(which(), ['ask', null, [a.id, b.id].sort()]);
  assert.throws(() => readFileSync(current), /ENOENT/);

  writeFileSync(current, a.id);
  rmSync(a.folder, { recursive: true });
  assert.deepEqual(which(), ['gone', null, [b.id]]);
  rmSync(b.folder, { recursive: true });
  assert.deepEqual(which(), ['gone', null, []]);

  mac.places.deleteAll();
  assert.equal(existsSync(mac.root), false);
  assert.deepEqual(which(), ['first', null, []]);
});

test('a daily copy crossing midnight counts only the day the edit began', async (t) => {
  const mac = await aMac(t);
  const { store, place } = await mac.begin();
  const list = store.lists()[0]!.id;
  store.add('task', task(list, 'First'));
  mac.clock.now.setHours(23, 59, 59);
  const copy = place.copy.bind(place);
  t.mock.method(place, 'copy', (...args: Parameters<Place['copy']>) => {
    const result = copy(...args);
    mac.nextDay();
    return result;
  });
  store.add('task', task(list, 'Second'));
  assert.equal(copies(place).length, 1);
  assert.equal(store.daysUsed(), 1);
});
