import assert from 'node:assert/strict';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  examine,
  hasTable,
  meta,
  openDatabase,
} from '../src/main/this-mac/database.ts';
import { exportText, saveExport } from '../src/main/this-mac/export.ts';
import { NotAllowed } from '../src/main/this-mac/fields.ts';
import {
  BadFile,
  countImport,
  importFile,
  readExport,
} from '../src/main/this-mac/import.ts';
import { search } from '../src/main/this-mac/search.ts';
import { Store } from '../src/main/this-mac/store.ts';
import {
  aMac,
  event,
  NAMES,
  note,
  task,
  temporary,
  written,
} from './this-mac-help.ts';

// The notes a person writes. The one line on Home has tests of its own.

const BOTH = { broughtBack: true, copies: true };
const NONE = new Date(0);
const formats = (folder: string) =>
  readdirSync(join(folder, 'copies')).filter((name) => name.includes('format'));
const versionOf = (text: string) => JSON.parse(text.split('\n')[0] ?? '');
/** The number each file says, of its own format and of who may read it. */
const numbers = (db: Parameters<typeof meta>[0]) => [
  meta(db, 'format'),
  meta(db, 'readable_from'),
];

test('who writes no note keeps a store that an older app can open', async (t) => {
  const { store, place } = await (await aMac(t)).begin();
  const list = store.lists()[0]?.id ?? '';
  const one = store.add('task', task(list, 'Water the plants'));
  store.add('event', event('Lunch'));
  store.remove('task', one.id);
  assert.deepEqual(store.all('note'), []);
  assert.deepEqual(store.trash().notes, []);
  assert.equal(store.read('note', one.id), null);
  assert.deepEqual(await search(store, 'soup'), []);
  store.emptyTrash();
  assert.equal(store.has('note'), false);
  assert.equal(versionOf(exportText(store.db, NONE)).version, 1);
  assert.deepEqual(formats(place.folder), []);
});

test('the first note comes after a copy, and everything else stays', async (t) => {
  const mac = await aMac(t);
  const { store, place, key } = await mac.begin();
  const list = store.lists()[0]?.id ?? '';
  const one = store.add('task', task(list, 'Water the plants'));
  const lunch = store.add('event', event('Lunch'));
  const before = exportText(store.db, NONE);
  const first = store.add('note', note('Phở', 'Beef\nand *ginger*'));
  assert.equal(store.has('note'), true);
  assert.equal(store.used().entries, 3);

  const [copy = '', ...others] = formats(place.folder);
  assert.deepEqual(others, []);
  const old = openDatabase(join(place.folder, 'copies', copy), key);
  assert.equal(hasTable(old, 'notes'), false);
  assert.equal(exportText(old, NONE), before);
  old.close();

  // Only once, however many there are later.
  const second = store.add('note', note('', ''));
  assert.deepEqual(formats(place.folder), [copy]);
  store.change('note', second.id, { content: written('Later') });
  store.db.close();
  const again = (await mac.start(place)).store;
  assert.deepEqual(again.read('note', first.id), first);
  assert.equal(again.read('note', second.id)?.text, 'Later');
  assert.deepEqual(again.tasks(list), [one]);
  assert.deepEqual(again.read('event', lunch.id), lunch);
});

test('the first note of an empty planner leaves a way back too', async (t) => {
  const mac = await aMac(t);
  const { store, place, key } = await mac.begin();
  const lists = store.lists();
  const before = exportText(store.db, NONE);
  store.add('note', note('Phở'));
  assert.deepEqual(numbers(store.db), ['2', '2']);
  store.add('note', note('Rice'));
  assert.equal(formats(place.folder).length, 1);

  const empty = place.earlier(key).find(({ entries }) => entries === 0);
  assert.ok(empty);
  assert.equal(empty.changed, null);
  place.goBack(empty, key, store.db);
  const back = (await mac.start(place)).store;
  // As before the first note, for an app that knows only the first format.
  assert.deepEqual(numbers(back.db), ['1', '1']);
  assert.equal(hasTable(back.db, 'notes'), false);
  assert.deepEqual(back.lists(), lists);
  assert.equal(exportText(back.db, NONE), before);
  // The two notes are not lost.
  const [last] = place.earlier(key);
  assert.ok(last);
  assert.equal(last.entries, 2);
  place.goBack(last, key, back.db);
  const again = (await mac.start(place)).store;
  assert.deepEqual(
    again
      .all('note')
      .map(({ title }) => title)
      .sort(),
    ['Phở', 'Rice']
  );
});

test('an empty planner that cannot be copied gets no first note', async (t) => {
  const mac = await aMac(t);
  const { store, place, key } = await mac.begin();
  const before = exportText(store.db, NONE);
  const folder = join(place.folder, 'copies');
  const away = join(place.folder, 'elsewhere');
  renameSync(folder, away);
  writeFileSync(folder, 'in the way');
  assert.throws(() => store.add('note', note('Soup')));
  assert.equal(store.has('note'), false);
  assert.deepEqual(numbers(store.db), ['1', '1']);
  assert.equal(exportText(store.db, NONE), before);
  rmSync(folder);
  renameSync(away, folder);
  store.add('note', note('Soup'));
  assert.deepEqual(
    place.earlier(key).map(({ entries }) => entries),
    [0]
  );
});

test('without a copy there is no first note, and nothing changes', async (t) => {
  const mac = await aMac(t);
  const { store } = await mac.begin();
  const list = store.lists()[0]?.id ?? '';
  store.add('task', task(list, 'Water the plants'));
  const before = exportText(store.db, NONE);
  let fails = true;
  const other = new Store(store.db, {
    now: () => mac.clock.now,
    names: NAMES,
    copy(kind) {
      if (kind === 'format' && fails) throw new Error('The disk is full');
      return true;
    },
    copyFailed: () => {},
  });
  assert.throws(() => other.add('note', note('Soup')), /disk is full/);
  assert.equal(other.has('note'), false);
  assert.equal(exportText(store.db, NONE), before);
  fails = false;
  other.add('note', note('Soup'));
  assert.equal(other.all('note').length, 1);
});

test('a power cut at any moment of the change loses nothing', async (t) => {
  const mac = await aMac(t);
  const { store, place, key } = await mac.begin();
  const list = store.lists()[0]?.id ?? '';
  for (let n = 0; n < 40; n++)
    store.add(
      'task',
      task(list, `Task ${n}`, { description: 'x'.repeat(999) })
    );
  store.db.close();
  const open = (await mac.start(place)).store;
  const names = open.tasks(list).map(({ name }) => name);
  open.add('note', note('Phở', 'y'.repeat(9_999)));

  const file = readFileSync(join(place.folder, 'mac.db'));
  const log = readFileSync(join(place.folder, 'mac.db-wal'));
  // The log has 32 bytes at its start, and 24 before each page.
  const PAGE = 24 + 4096;
  const pages = Math.floor((log.length - 32) / PAGE);
  assert.ok(pages > 5);
  const folder = join(temporary(t), 'cut');
  const seen = new Set<string>();
  for (let page = 0; page <= pages; page++)
    for (const more of [0, 1, 24, 2_000]) {
      const end = Math.min(32 + page * PAGE + more, log.length);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'mac.db'), file);
      writeFileSync(join(folder, 'mac.db-wal'), log.subarray(0, end));
      const db = openDatabase(join(folder, 'mac.db'), key);
      const found = examine(db, place.id);
      const kept = db
        .prepare('SELECT name FROM tasks ORDER BY position')
        .pluck()
        .all();
      const isNew = hasTable(db, 'notes');
      db.close();
      assert.ok(found.state === 'good', `page ${page} and ${more} bytes`);
      assert.equal(found.entries, isNew ? 41 : 40);
      assert.deepEqual(kept, names);
      seen.add(isNew ? 'new' : 'old');
    }
  assert.deepEqual([...seen], ['old', 'new']);
});

test('notes travel in an export, and a second import adds nothing', async (t) => {
  const folder = temporary(t);
  const { store } = await (await aMac(t)).begin();
  const list = store.lists()[0]?.id ?? '';
  store.add('task', task(list, 'Water the plants'));
  const soup = store.add('note', note('Phở', '[[Ginger]] "\\ \n\t🍜'));
  // Every character of it is four in the file.
  store.add('note', note('Long', '"'.repeat(490_000)));
  store.remove('note', store.add('note', note('Old')).id);
  const path = join(folder, 'export.jsonl');
  const text = exportText(store.db, NONE);
  assert.equal(versionOf(text).version, 2);
  // The plain text is made anew, so a file can't bring another one along.
  assert.ok(!text.includes('"text":"[['));
  saveExport(path, text, readExport);
  const file = readExport(path);

  const target = await (await aMac(t)).begin();
  const other = target.store;
  other.add('event', event('Lunch'));
  const counts = countImport(other, file, BOTH);
  // Counting leaves nothing behind, no table either.
  assert.equal(other.has('note'), false);
  assert.deepEqual([counts.added, counts.trash], [4, 1]);
  const copy = () => void target.place.copy(other.db, target.key, 'before');
  assert.deepEqual(importFile(other, file, BOTH, copy), counts);
  assert.equal(other.read('note', soup.id)?.text, soup.text);
  assert.equal(other.trash().notes[0]?.title, 'Old');
  const twice = importFile(other, file, BOTH, () => {});
  assert.deepEqual([twice.added, twice.copied, twice.here], [0, 0, 3]);

  // Changed on both sides: both stay.
  other.change('note', soup.id, { content: written('Mine') });
  assert.equal(importFile(other, file, BOTH, () => {}).copied, 1);
  assert.deepEqual(
    other
      .all('note')
      .filter(({ title }) => title === 'Phở')
      .map(({ text }) => text)
      .sort(),
    [soup.text, 'Mine'].sort()
  );

  // An older app would not know what this is, so the number has to say it.
  writeFileSync(path, text.replace('"version":2', '"version":1'));
  assert.throws(
    () => readExport(path),
    (error) => error instanceof BadFile && error.why === 'damaged'
  );
});

test('a deleted note leaves for good like everything else', async (t) => {
  const mac = await aMac(t);
  const { store } = await mac.begin();
  const kept = store.add('note', note('Kept'));
  const { id } = store.add('note', note('Thrown away'));
  store.remove('note', id);
  assert.deepEqual(
    store.all('note').map(({ title }) => title),
    ['Kept']
  );
  store.bringBack('note', id);
  assert.equal(store.all('note').length, 2);
  store.remove('note', id);
  for (let day = 0; day < 31; day++) {
    mac.nextDay();
    store.change('note', kept.id, { content: written(`Day ${day}`) });
  }
  assert.deepEqual(store.trash().notes, []);
  assert.equal(store.used().entries, 1);
});

test('a formatted text stays as it is, and its words are taken from it', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const text = (words: string, ...marks: string[]) => ({
    type: 'text',
    text: words,
    ...(marks.length > 0 && { marks: marks.map((type) => ({ type })) }),
  });
  const line = (...content: object[]) => ({ type: 'paragraph', content });
  const content = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [text('Phở')] },
      line(text('Beef and '), text('gin', 'bold'), text('ger')),
      {
        type: 'bulletList',
        content: ['Salt', 'Lime'].map((one) => ({
          type: 'listItem',
          content: [line(text(one))],
        })),
      },
      line(text('Ask '), { type: 'mention', attrs: { label: 'Lan' } }),
      line(text('One'), { type: 'hardBreak' }, text('Two')),
      { type: 'fromALaterEditor', attrs: { size: 3 }, more: [1] },
    ],
  };
  const { id } = store.add('note', { title: '', content, archived: false });
  const kept = store.read('note', id);
  assert.deepEqual(JSON.parse(kept?.content ?? ''), content);
  assert.equal(
    kept?.text,
    'Phở\nBeef and ginger\nSalt\nLime\nAsk Lan\nOne\nTwo\n'
  );
  // What the page says about the plain text doesn't count.
  store.change('note', id, { text: 'Something else', archived: true });
  assert.equal(store.read('note', id)?.text, kept?.text);
  assert.equal(store.read('note', id)?.archived, 1);
  assert.equal((await search(store, 'ginger'))?.[0]?.id, id);

  let deep: object = line(text('x'));
  for (let level = 0; level < 101; level++)
    deep = { type: 'blockquote', content: [deep] };
  let deeper: object = {};
  for (let level = 0; level < 100_000; level++) deeper = { content: [deeper] };
  const cyclic: Record<string, unknown> = { type: 'doc' };
  cyclic.attrs = { cyclic };
  for (const wrong of [
    undefined,
    null,
    '',
    'Just words',
    '{"type":"doc"',
    [],
    line(text('No document')),
    { type: 'doc', content: 'x' },
    { type: 'doc', content: [null] },
    { type: 'doc', content: [{ type: 'text' }] },
    { type: 'doc', content: [{ type: '' }] },
    { type: 'doc', content: [deep] },
    { type: 'doc', content: [deeper] },
    { type: 'doc', content: [line(text('x'.repeat(1_000_000)))] },
    { type: 'doc', attrs: { n: 1n } },
    cyclic,
  ])
    assert.throws(
      () => store.change('note', id, { content: wrong }),
      (error) => error instanceof NotAllowed && error.field === 'content'
    );
  assert.throws(
    () => store.change('note', id, { archived: null }),
    (error) => error instanceof NotAllowed && error.field === 'archived'
  );
  assert.deepEqual(JSON.parse(store.read('note', id)?.content ?? ''), content);
});
