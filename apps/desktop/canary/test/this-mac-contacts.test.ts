import assert from 'node:assert/strict';
import { existsSync, readdirSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  examine,
  hasTable,
  meta,
  openDatabase,
} from '../src/main/this-mac/database.ts';
import {
  EXPORT_VERSION,
  exportText,
  saveExport,
} from '../src/main/this-mac/export.ts';
import { contactFields, NotAllowed } from '../src/main/this-mac/fields.ts';
import {
  BadFile,
  countImport,
  importFile,
  readExport,
} from '../src/main/this-mac/import.ts';
import { messageText } from '../src/main/this-mac/message-text.ts';
import {
  copies as showCopies,
  copyFacts,
} from '../src/main/this-mac/messages.ts';
import { search } from '../src/main/this-mac/search.ts';
import {
  aMac,
  contact,
  event,
  note,
  task,
  temporary,
} from './this-mac-help.ts';

const BOTH = { broughtBack: true, copies: true };
const NONE = new Date(0);
const lan = contact('Nguyễn Thị Lan', {
  company: 'Hoa Sen; "Quán", Ltd.',
  phones: '+84 90 000 00 01\n028 0000 0002',
  emails: 'lan@example.com',
  birthday: '--02-29',
  address: '1 Đường Hoa\nQuận 1',
  note: 'Likes 🍜, not \\ beef',
});
const formats = (folder: string) =>
  readdirSync(join(folder, 'copies')).filter((name) => name.includes('format'));
const versionOf = (text: string) =>
  JSON.parse(text.split('\n')[0] ?? '').version;
const refusedAt = (field: string) => (error: unknown) =>
  error instanceof NotAllowed && error.field === field;
/** The number each file says, of its own format and of who may read it. */
const numbers = (db: Parameters<typeof meta>[0]) => [
  meta(db, 'format'),
  meta(db, 'readable_from'),
];

async function begin(t: TestContext) {
  const mac = await aMac(t);
  return { mac, ...(await mac.begin()) };
}

test('the first contact comes after one copy, with or without notes', async (t) => {
  for (const hasNote of [false, true]) {
    const { mac, store, place, key } = await begin(t);
    const list = store.lists()[0]?.id ?? '';
    const one = store.add('task', task(list, 'Water the plants'));
    const lunch = store.add('event', event('Lunch'));
    const soup = hasNote && store.add('note', note('Phở', 'Beef'));
    assert.deepEqual(numbers(store.db), hasNote ? ['2', '2'] : ['1', '1']);
    const copies = formats(place.folder).length;
    const before = exportText(store.db, NONE);

    const first = store.add('contact', lan);
    assert.deepEqual(numbers(store.db), ['3', '3']);
    const earlier = place.earlier(key);
    const newest = earlier[0];
    assert.ok(newest);
    assert.equal(newest.format, hasNote ? 2 : 1);
    const compatible = earlier.find((copy) => copy.format === 1);
    assert.ok(compatible);
    for (const language of ['en', 'vi'] as const) {
      const said = { language, t: messageText(language), now: NONE };
      const label =
        language === 'en'
          ? 'Newest copy for 1.0'
          : 'Bản mới nhất mở được bằng 1.0';
      assert.ok(showCopies(earlier, said).includes(label));
      assert.ok(
        !showCopies(
          earlier.filter((copy) => copy.format > 1),
          said
        ).includes(label)
      );
      const tooNew =
        language === 'en' ? 'Requires a newer version' : '1.0 không mở được';
      assert.equal(copyFacts(newest, said).includes(tooNew), hasNote);
      assert.ok(!copyFacts(compatible, said).includes(tooNew));
    }
    const made = formats(place.folder);
    assert.equal(made.length, copies + 1);
    const [copy = ''] = made.sort().reverse();
    const old = openDatabase(join(place.folder, 'copies', copy), key);
    assert.equal(hasTable(old, 'contacts'), false);
    assert.equal(exportText(old, NONE), before);
    old.close();

    store.add('contact', contact('Minh'));
    assert.equal(formats(place.folder).length, copies + 1);
    store.db.close();
    const again = (await mac.start(place)).store;
    assert.deepEqual(again.read('contact', first.id), first);
    assert.equal(first.phones, lan.phones);
    assert.deepEqual(again.tasks(list), [one]);
    assert.deepEqual(again.read('event', lunch.id), lunch);
    if (soup) assert.deepEqual(again.read('note', soup.id), soup);
    // Each kind gets its table with its own first entry, in any order.
    assert.equal(hasTable(again.db, 'notes'), hasNote);
    assert.equal(again.add('note', note('', 'Later')).text, 'Later');
    assert.deepEqual(numbers(again.db), ['3', '3']);
    const found = examine(again.db, place.id);
    assert.ok(found.state === 'good');
    assert.equal(found.entries, hasNote ? 6 : 5);
  }
});

test('whoever keeps no contact keeps the format of an older app', async (t) => {
  const { store, place } = await begin(t);
  store.add('note', note('Phở'));
  // The empty planner from before the note, for an app that knows no notes.
  const before = formats(place.folder);
  assert.equal(before.length, 1);
  assert.deepEqual(store.all('contact'), []);
  assert.deepEqual(store.trash().contacts, []);
  // What is refused changes nothing, and makes no copy either.
  assert.throws(() => store.add('contact', contact(' ')), refusedAt('name'));
  assert.deepEqual(numbers(store.db), ['2', '2']);
  assert.deepEqual(formats(place.folder), before);
  assert.equal(versionOf(exportText(store.db, NONE)), 2);
});

test('what a contact may hold', () => {
  const fields = (more: object) => contactFields(contact('Lan', more));
  assert.equal(
    fields({ phones: ' 0901 \n\n0901\n 02  8 \n' }).phones,
    '0901\n02 8'
  );
  for (const birthday of [null, '1990-04-15', '--04-15', '--02-29'])
    assert.equal(fields({ birthday }).birthday, birthday);
  for (const birthday of [
    '',
    '--02-30',
    '--4-15',
    '--04-15-1',
    '1990-02-29',
    0,
  ])
    assert.throws(() => fields({ birthday }), refusedAt('birthday'));
  assert.throws(() => fields({ emails: 'x'.repeat(321) }), refusedAt('emails'));
  const many = Array.from({ length: 51 }, (_, n) => `09${n}`).join('\n');
  assert.throws(() => fields({ phones: many }), refusedAt('phones'));
  assert.throws(() => fields({ note: null }), refusedAt('note'));
  assert.throws(() => contactFields(contact(' \n')), refusedAt('name'));
  // A number without a name is somebody too.
  assert.equal(contactFields(contact('', { phones: '0901' })).name, '');
});

test('contacts travel in an export, and a second import adds nothing', async (t) => {
  const { store } = await begin(t);
  const first = store.add('contact', lan);
  store.add('contact', contact('Long', { note: '"\n'.repeat(50_000) }));
  store.remove('contact', store.add('contact', contact('Old')).id);
  const path = join(temporary(t), 'export.jsonl');
  const text = exportText(store.db, NONE);
  assert.equal(versionOf(text), 3);
  saveExport(path, text, readExport);
  const file = readExport(path);

  const target = await begin(t);
  const other = target.store;
  other.add('event', event('Lunch'));
  const counts = countImport(other, file, BOTH);
  // Counting leaves nothing behind, no table either.
  assert.equal(other.has('contact'), false);
  assert.deepEqual(numbers(other.db), ['1', '1']);
  assert.deepEqual([counts.added, counts.trash], [3, 1]);
  const copy = () => void target.place.copy(other.db, target.key, 'before');
  assert.deepEqual(importFile(other, file, BOTH, copy), counts);
  assert.equal(other.read('contact', first.id)?.note, lan.note);
  const twice = importFile(other, file, BOTH, () => {});
  assert.deepEqual([twice.added, twice.copied, twice.here], [0, 0, 2]);

  // Changed on both sides: both stay.
  other.change('contact', first.id, { phones: '0999' });
  assert.equal(importFile(other, file, BOTH, () => {}).copied, 1);
  assert.equal(other.all('contact').length, 3);

  // A lower number would make an older app call its own file damaged.
  for (const version of [1, 2]) {
    writeFileSync(path, text.replace('"version":3', `"version":${version}`));
    assert.throws(
      () => readExport(path),
      (error) => error instanceof BadFile && error.why === 'damaged'
    );
  }
  writeFileSync(
    path,
    text.replace('"version":3', `"version":${EXPORT_VERSION + 1}`)
  );
  assert.throws(
    () => readExport(path),
    (error) => error instanceof BadFile && error.why === 'too-new'
  );
});

test('contacts are found, counted and deleted like everything else', async (t) => {
  const { mac, store } = await begin(t);
  const { id } = store.add('contact', lan);
  const minh = store.add(
    'contact',
    contact('', { emails: 'minh@example.com' })
  );
  const found = async (typed: string) =>
    (await search(store, typed))?.map(({ kind, name }) => [kind, name]);
  assert.deepEqual(await found('nguyen'), [['contact', 'Nguyễn Thị Lan']]);
  assert.deepEqual(await found('hoa sen'), [['contact', 'Nguyễn Thị Lan']]);
  assert.deepEqual(await found('minh'), [['contact', 'minh@example.com']]);

  // As typed in one go, although it was written down with spaces.
  assert.deepEqual(await found('84900000001'), [['contact', 'Nguyễn Thị Lan']]);

  const { bytes } = store.used();
  store.change('contact', minh.id, { address: 'Đà' });
  assert.equal(store.used().bytes, bytes + 4);
  store.remove('contact', id);
  assert.deepEqual(await found('nguyen'), []);
  store.bringBack('contact', id);
  assert.equal(store.read('contact', id)?.deleted_at, null);
  store.remove('contact', id);
  for (let day = 0; day < 31; day++) {
    mac.nextDay();
    store.change('contact', minh.id, { note: `Day ${day}` });
  }
  assert.deepEqual(store.trash().contacts, []);
  assert.equal(store.read('contact', id), null);
  assert.equal(store.used().entries, 1);
});

test('with only notes, or only contacts, there is a daily copy to go back to', async (t) => {
  for (const kind of ['note', 'contact'] as const) {
    const { mac, store, place, key } = await begin(t);
    const copies = () => {
      const folder = join(place.folder, 'copies');
      const names = existsSync(folder) ? readdirSync(folder) : [];
      // A copy of the key lies there as well.
      return names.filter((one) => one.endsWith('.db'));
    };
    const name = kind === 'note' ? 'title' : 'name';
    const first = kind === 'note' ? note('Phở', 'Beef') : contact('Lan');
    const { id } = store.add(kind, first);
    // Only the empty planner from before it, for an older app.
    assert.deepEqual(copies(), ['00000001-format.db']);
    const before = store.read(kind, id);
    store.change(kind, id, { [name]: 'Second' });
    const both = ['00000001-format.db', '00000002-daily.db'];
    assert.deepEqual(copies().sort(), both);
    store.change(kind, id, { [name]: 'Third' });
    assert.deepEqual(copies().sort(), both);

    const [copy] = place.earlier(key);
    assert.ok(copy);
    assert.deepEqual([copy.entries, copy.changed], [1, before?.changed_at]);
    place.goBack(copy, key, store.db);
    const again = (await mac.start(place)).store;
    assert.deepEqual(again.read(kind, id), before);
    const found = examine(again.db, place.id);
    assert.ok(found.state === 'good');
    assert.equal(found.entries, 1);
    again.db.close();

    // The copy is all that is left.
    truncateSync(join(place.folder, 'mac.db'), 0);
    const look = await mac.look(place);
    assert.ok(look.state === 'gone');
    assert.ok(
      look.earlier.some(({ from, entries }) => from === 'copy' && entries === 1)
    );
  }
});
