import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { BadFile, importFile } from '../src/main/this-mac/import.ts';
import type { Contact } from '../src/main/this-mac/store.ts';
import { contactsText, readContacts } from '../src/main/this-mac/vcard.ts';
import { aMac, contact, temporary } from './this-mac-help.ts';

// Everybody here is invented.

const NOW = new Date(2026, 11, 24);
const BOTH = { broughtBack: true, copies: true };

function reader(t: TestContext) {
  const path = join(temporary(t), 'contacts.vcf');
  return (content: string | Uint8Array) => {
    writeFileSync(path, content);
    return readContacts(path, NOW);
  };
}
const card = (...lines: string[]) =>
  ['BEGIN:VCARD', 'VERSION:3.0', ...lines, 'END:VCARD', ''].join('\r\n');
const isBad = (why: BadFile['why']) => (error: unknown) =>
  error instanceof BadFile && error.why === why;

test('what this Mac writes, it reads back the same', async (t) => {
  const read = reader(t);
  const { store } = await (await aMac(t)).begin();
  const empty = contact('');
  const all = [
    {
      ...empty,
      name: 'Nguyễn; Thị, "Lan" \\n: x',
      company: 'Hoa Sen; Quán, Ltd.',
      phones: '+84 90 000 00 01\n028;ext=2',
      emails: 'lan@example.com\nlan@example.org',
      birthday: '1990-04-15',
      address: '1 Đường Hoa, Quận 1\nTP. HCM; VN',
      note: `${'🍜 phở '.repeat(40)}\n\nEND:VCARD\nTEL:0`,
    },
    { ...empty, name: 'Minh', birthday: '--02-29' },
    { ...empty, name: 'Year', birthday: '1604-02-29' },
  ].map((fields) => store.add('contact', fields));
  const text = contactsText(store.all('contact'));
  for (const line of text.split('\r\n'))
    assert.ok(Buffer.byteLength(line) <= 75);
  const file = read(text);
  const byId = (rows: { id: string }[]) =>
    rows.sort((a, b) => (a.id < b.id ? -1 : 1));
  const fieldsOf = ({ id, ...row }: Contact) => ({
    id,
    fields: Object.fromEntries(
      Object.keys(empty).map((name) => [name, row[name as keyof typeof row]])
    ),
  });
  assert.deepEqual(
    byId(file.contacts.map(({ id, fields }) => ({ id, fields }))),
    byId(all.map(fieldsOf))
  );
  assert.equal(file.leftOut, 0);
  const twice = importFile(store, file, BOTH, () => {});
  assert.deepEqual([twice.added, twice.copied, twice.here], [0, 0, 3]);
});

test('a contact as Apple writes it', async (t) => {
  const read = reader(t);
  const text = card(
    'PRODID:-//Apple Inc.//macOS 27.2//EN',
    'N:Trần;Bình;Văn;Dr.;',
    'FN:Dr. Bình Văn Trần',
    'ORG:Hoa Sen;Kitchen',
    'TITLE:Cook',
    'item1.EMAIL;type=INTERNET;type=pref:binh@example.com',
    'item1.X-ABLabel:_$!<Other>!$_',
    'TEL;type=CELL;type=VOICE:0900 000 003',
    'item2.ADR;type=HOME;type=pref:;;2 Đường Lá;Huế;;530000;Vietnam',
    'NOTE:Two\\nlines\\, here',
    'BDAY;X-APPLE-OMIT-YEAR=1604:1604-04-15',
    'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAAAQABAAD/',
    ' 2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkI==',
    'UID:1B2C3D4E-0000-4000-8000-00000000ABCD:ABPerson'
  );
  const file = read(text + text);
  assert.equal(file.contacts.length, 1);
  assert.ok(file.leftOut > 0);
  assert.deepEqual(file.contacts[0], {
    id: '1b2c3d4e-0000-4000-8000-00000000abcd',
    fields: {
      name: 'Dr. Bình Văn Trần',
      company: 'Hoa Sen, Kitchen',
      phones: '0900 000 003',
      emails: 'binh@example.com',
      birthday: '--04-15',
      address: '2 Đường Lá, Huế, 530000, Vietnam',
      note: 'Cook\nTwo\nlines, here',
    },
    created: NOW.getTime(),
    trash: false,
    moved: false,
  });
});

test('the older and the newer version of the format', async (t) => {
  const read = reader(t);
  const old = [
    'BEGIN:VCARD',
    'VERSION:2.1',
    'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Ph=E1=BA=A1m;=C3=81nh=',
    ' M=C3=A2y;;;',
    'TEL;CELL;PREF:0900000004',
    'BDAY:19850230',
    'END:VCARD',
  ].join('\n');
  const [first] = read(old).contacts;
  assert.equal(first?.fields.name, 'Ánh Mây Phạm');
  // No day of any calendar: kept as it is, in the note.
  assert.equal(first?.fields.birthday, null);
  assert.equal(first?.fields.note, '19850230');
  // Without an ID in the file, it is still the same the next time.
  assert.equal(read(old).contacts[0]?.id, first?.id);

  const latest = card(
    'FN;LANGUAGE="vi:VN;x":Mai',
    'TEL;VALUE=uri;TYPE="voice,cell":tel:+84-90-000-0005',
    'EMAIL:mailto:mai@example.com',
    'BDAY:--0415',
    'UID:urn:uuid:1b2c3d4e-0000-4000-8000-00000000abce'
  );
  const wide = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(latest, 'utf16le'),
  ]);
  for (const content of [latest, wide]) {
    const [mai] = read(content).contacts;
    assert.equal(mai?.id, '1b2c3d4e-0000-4000-8000-00000000abce');
    assert.deepEqual(
      [mai?.fields.name, mai?.fields.phones, mai?.fields.emails],
      ['Mai', '+84-90-000-0005', 'mai@example.com']
    );
    assert.equal(mai?.fields.birthday, '--04-15');
  }
});

test('two people with one ID both stay, and none replaces one here', async (t) => {
  const read = reader(t);
  const { store } = await (await aMac(t)).begin();
  const mine = store.add('contact', contact('Mine'));
  const uid = `UID:${mine.id}`;
  const file = read(card('FN:Other', uid) + card('FN:Third', uid));
  assert.equal(new Set(file.contacts.map(({ id }) => id)).size, 2);
  importFile(store, file, BOTH, () => {});
  importFile(store, file, BOTH, () => {});
  assert.deepEqual(
    store
      .all('contact')
      .map(({ name }) => name)
      .sort(),
    ['Mine', 'Other', 'Third']
  );
  assert.deepEqual(store.read('contact', mine.id), mine);
});

test('one strange contact does not stop the others', (t) => {
  const read = reader(t);
  const long = 'call after six, '.repeat(9).trim();
  const file = read(
    card('FN:Lan') +
      card('PHOTO:abc') +
      card('NOTE:The plumber\\nblue van') +
      card('FN:Minh', `TEL:${long}`, 'TEL:0901')
  );
  assert.deepEqual(
    file.contacts.map(({ fields }) => [
      fields.name,
      fields.phones,
      fields.note,
    ]),
    [
      ['Lan', '', ''],
      ['The plumber', '', 'The plumber\nblue van'],
      ['Minh', '0901', long],
    ]
  );
  assert.equal(file.leftOut, 1);
});

test('a file that is not whole, no text or not valid is refused', (t) => {
  const read = reader(t);
  const good = card('FN:Lan');
  for (const [content, why] of [
    ['', 'not-ours'],
    ['a letter', 'not-ours'],
    [`${good}BEGIN:VCARD\nFN:Cut`, 'incomplete'],
    [`BEGIN:VCARD\n${good}`, 'damaged'],
    [`${good}END:VCARD`, 'damaged'],
    [card('FN;CHARSET=no-such;ENCODING=QUOTED-PRINTABLE:a=41'), 'damaged'],
    [card('FN;ENCODING=QUOTED-PRINTABLE:=FF'), 'damaged'],
    // Another alphabet than the file says: never filled in with "�".
    [Buffer.from(card('FN:Lán'), 'latin1'), 'not-ours'],
  ] as const)
    assert.throws(() => read(content), isBad(why), JSON.stringify(content));
  assert.throws(() => readContacts(join(temporary(t), 'none.vcf'), NOW), {
    code: 'ENOENT',
  });
});

test('a file made to take long does not', { timeout: 10_000 }, (t) => {
  const read = reader(t);
  const long = 'x'.repeat(2_000_000);
  read(
    card('FN:Lan', `PHOTO:${long}`, ...Array(50_000).fill(` ${'='.repeat(70)}`))
  );
  read(
    card(
      'FN:Lan',
      `X-A;${';'.repeat(500_000)}"${long}:1`,
      `N:${'\\'.repeat(9)}`
    )
  );
});
