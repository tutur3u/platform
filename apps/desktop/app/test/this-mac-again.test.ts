import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { FromApp } from '../src/main/this-mac/apps/app.ts';
import { examine, meta, setMeta } from '../src/main/this-mac/database.ts';
import { exportText } from '../src/main/this-mac/export.ts';
import {
  contactFields,
  NotAllowed,
  noteFields,
} from '../src/main/this-mac/fields.ts';
import {
  BadFile,
  bringsNewKind,
  importFile,
  nothing,
  readExport,
} from '../src/main/this-mac/import.ts';
import { contactsText, readContacts } from '../src/main/this-mac/vcard.ts';
import { aMac, contact, note, temporary } from './this-mac-help.ts';

// What is stored once has to be good a second time. Everybody is invented.

const NOW = new Date(2026, 11, 24);
const BOTH = { broughtBack: true, copies: true };
const begin = async (t: TestContext) => (await aMac(t)).begin();

function reader(t: TestContext) {
  const path = join(temporary(t), 'contacts.vcf');
  return (content: string) => {
    writeFileSync(path, content);
    return readContacts(path, NOW);
  };
}
const card = (...lines: string[]) =>
  ['BEGIN:VCARD', 'VERSION:3.0', ...lines, 'END:VCARD', ''].join('\r\n');

test('every contact that can be kept comes back as the same', async (t) => {
  const read = reader(t);
  const { store } = await begin(t);
  const all = [
    contact('', { company: 'Hoa Sen' }),
    contact('', { company: 'Hoa Sen\nKitchen' }),
    contact('', { phones: '0900 000 001\n0900 000 002' }),
    contact('', { emails: 'lan@example.com' }),
    contact('Lan', { note: 'Likes rice\n' }),
    contact('Lan\nNguyễn'),
    contact('\n  Lan  Anh ', { address: ' 1 Đường Hoa\n\n', note: '\n' }),
    contact('  ', { company: ' Hoa Sen ', phones: 'tel:0900 000 003' }),
    contact('Hoa Sen', { company: 'Hoa Sen' }),
    contact('', { company: 'x'.repeat(255), note: ' y' }),
    contact('Minh', { emails: 'mailto:minh@example.com' }),
  ].map((fields) => store.add('contact', fields));
  for (const one of all) {
    const file = read(contactsText([one]));
    const { here, added, copied } = importFile(store, file, BOTH, () => {});
    assert.deepEqual([here, added, copied], [1, 0, 0], JSON.stringify(one));
  }
  // On another Mac too, and from there again.
  const { store: other } = await begin(t);
  const text = contactsText(store.all('contact'));
  assert.equal(importFile(other, read(text), BOTH, () => {}).added, 11);
  assert.equal(other.read('contact', all[0]?.id ?? '')?.name, '');
  assert.equal(other.read('contact', all[5]?.id ?? '')?.name, 'Lan\nNguyễn');
  for (const again of [text, contactsText(other.all('contact'))]) {
    const file = read(again);
    const { here, added, copied } = importFile(other, file, BOTH, () => {});
    assert.deepEqual([here, added, copied], [11, 0, 0]);
  }
  // Whoever really was changed still comes in beside the one that is here.
  const [first] = all;
  assert.ok(first);
  store.change('contact', first.id, { phones: '0999' });
  assert.equal(importFile(store, read(text), BOTH, () => {}).copied, 1);
});

test('one contact with too much does not stop an address book', (t) => {
  const read = reader(t);
  const long = 'x'.repeat(300);
  const place = 'Long Street '.repeat(100).trim();
  const phones = Array.from({ length: 60 }, (_, at) => `TEL:09${at}`);
  const file = read(
    card('FN:Lan') +
      card(`FN:${long}`) +
      card('FN:Shop', `ORG:${long}`, `ADR:;;${place};;;;`) +
      card('FN:Many', ...phones) +
      card('FN:Writer', `NOTE:${'y'.repeat(100_001)}`) +
      card('FN:Minh')
  );
  const all = file.contacts.map(({ fields }) => fields);
  const [, tall, shop, many, writer] = all;
  assert.equal(file.contacts.length, 6);
  assert.deepEqual([tall?.name, tall?.note], ['x'.repeat(255), long]);
  assert.deepEqual([shop?.company, shop?.address], ['x'.repeat(255), '']);
  assert.equal(shop?.note, `${place}\n${long}`);
  assert.equal(many?.phones.split('\n').length, 50);
  assert.equal(many?.note.split('\n').length, 10);
  // Only what stands nowhere is counted.
  assert.equal(writer?.note.length, 100_000);
  assert.equal(file.leftOut, 1);
  for (const fields of all) assert.deepEqual(contactFields(fields), fields);
});

test('what a contact file says twice or in its own words is not lost', (t) => {
  const read = reader(t);
  const twice = read(
    card('FN:Lan', 'FN:Lan Anh', 'BDAY:1990-04-15', 'BDAY:1991-04-15')
  );
  assert.equal(twice.contacts[0]?.fields.birthday, '1990-04-15');
  assert.equal(twice.contacts[0]?.fields.note, 'Lan Anh\n1991-04-15');
  assert.equal(twice.leftOut, 0);
  const label = (text: string) =>
    read(card('FN:Lan', 'item1.TEL:0901', `item1.X-ABLabel:${text}`)).leftOut;
  assert.deepEqual([label('_$!<Home>!$_'), label('Boat')], [0, 1]);
});

test('two people with one ID stay two, in any order', async (t) => {
  const read = reader(t);
  const { store } = await begin(t);
  const uid = 'UID:1b2c3d4e-0000-4000-8000-00000000abcd';
  const [lan, minh] = [card('FN:Lan', uid), card('FN:Minh', uid)];
  for (const text of [lan + minh, minh + lan])
    importFile(store, read(text), BOTH, () => {});
  assert.equal(store.all('contact').length, 2);
});

test('a contact file made to fill the memory', { timeout: 20_000 }, (t) => {
  const read = reader(t);
  const many = ';'.repeat(3_000_000);
  const file = read(
    card('FN:Lan', `N:${many}`, `ORG:${many}`, `ADR:${many}`, `TEL;${many}:1`) +
      card('FN:Minh', 'x\r\n'.repeat(1_000_000))
  );
  assert.equal(file.contacts.length, 2);
  assert.equal(file.leftOut, 2);
});

test('a note that is taken once is taken again, unchanged', async (t) => {
  const doc = (inside: string) => `{"type":"doc","attrs":{"n":${inside}}}`;
  const numbers = (count: number) =>
    doc(`[${Array(count).fill('1e20').join()}]`);
  const deep = (levels: number) => doc('['.repeat(levels) + ']'.repeat(levels));
  const given = (content: string) => ({ title: '', archived: 0, content });
  const isRefused = (error: unknown) =>
    error instanceof NotAllowed && error.field === 'content';
  for (const content of [
    numbers(40_000),
    deep(200),
    doc('-0'),
    doc('"\\u0000"'),
  ]) {
    const once = noteFields(given(content));
    assert.deepEqual(noteFields(once), once);
  }
  // Within the limit as it was written, but not as it would be kept.
  const grows = numbers(190_000);
  assert.ok(grows.length < 1_000_000);
  assert.throws(() => noteFields(given(grows)), isRefused);
  assert.throws(() => noteFields(given(deep(1_000))), isRefused);

  // From a file too: nothing comes in that no export could bring back.
  const { store } = await begin(t);
  store.add('note', note('Phở'));
  const lines = exportText(store.db, NOW)
    .split('\n')
    .map((line) => {
      if (!line.startsWith('{"note"')) return line;
      const row = JSON.parse(line);
      row.note.content = grows;
      return JSON.stringify(row);
    });
  const path = join(temporary(t), 'export.jsonl');
  writeFileSync(path, lines.join('\n'));
  assert.throws(
    () => readExport(path),
    (error) => error instanceof BadFile && error.why === 'damaged'
  );
});

test('what moved to the account brings no new format', async (t) => {
  const { store } = await begin(t);
  const base = {
    id: '1b2c3d4e-0000-4000-8000-00000000abcd',
    created: 0,
    trash: false,
    moved: true,
  };
  const doc: FromApp = { ...base, fields: {} };
  const file = {
    ...nothing(),
    notes: [{ ...base, fields: noteFields(note('Phở')) }],
    contacts: [{ ...base, fields: contactFields(contact('Lan')) }],
    others: new Map([['doc', [doc]]]),
  };
  assert.equal(bringsNewKind(store, file), false);
  const others = new Map([['doc', [{ ...doc, moved: false }]]]);
  assert.equal(bringsNewKind(store, { ...file, others }), true);
  const { moved, added } = importFile(store, file, BOTH, () => {});
  assert.deepEqual([moved, added], [3, 0]);
  assert.equal(meta(store.db, 'format'), '1');
  assert.equal(meta(store.db, 'tables') ?? '', '');
});

test('a table that the file does not name is damage', async (t) => {
  const { store, place } = await begin(t);
  store.add('contact', contact('Lan'));
  assert.equal(examine(store.db, place.id).state, 'good');
  const named = meta(store.db, 'tables') ?? '';
  setMeta(store.db, 'tables', '');
  assert.equal(examine(store.db, place.id).state, 'damaged');
  setMeta(store.db, 'tables', named);
  assert.equal(examine(store.db, place.id).state, 'good');
});
