import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { birthdaysIn, nextBirthday, parseBirthday } from '../src/domain/birthday';
import { localDay } from '../src/guidance/facts';
import type { Guidance, Undo } from '../src/guidance/types';
import { dispatch } from '../src/server/router';
import { fieldColumns, sortRows } from '../src/ui/lib/explorer-query';
import { memoryKeychain, temporaryHome } from './helpers';

const CONTACTS = 'default-contacts';
let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
const open = () => { app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); };
beforeEach(() => { data = temporaryHome(); open(); });
afterEach(() => { app.close(); data.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const contact = (value: object) => app.store.createRecords(CONTACTS, [value])[0]!;
const facts = async (id: string) => (await call<Guidance>('GET', `/api/records/${id}/guidance`)).facts;
const births = async (id: string) => (await facts(id)).filter((fact) => fact.kind === 'birth');
const day = (offset: number) => { const date = new Date(); date.setDate(date.getDate() + offset); return localDay(date.getTime()); };
const event = (title: string, start_date: string) => app.store.createRecords('default-events', [{ title, start_date, end_date: start_date }])[0]!;

test('a birthday is read the way people write it, with or without the year', () => {
  for (const text of ['4 May', 'May 4', '4th of May', '4 thg 5', 'ngày 4 tháng 5', '--05-04']) expect(parseBirthday(text)).toBe('--05-04');
  for (const text of ['4 May 1990', 'May 4, 1990', '1990-05-04', '4 tháng 5 năm 1990', '4 thg 5, 1990']) expect(parseBirthday(text)).toBe('1990-05-04');
  expect(parseBirthday('4/5/1990')).toBeNull();
  expect(parseBirthday('4/5/1990', true)).toBe('1990-05-04');
  expect(parseBirthday('13/5')).toBe('--05-13');
  expect(parseBirthday('29 Feb')).toBe('--02-29');
  for (const text of ['29 Feb 1990', '31 April', 'around May', '']) expect(parseBirthday(text)).toBeNull();
});

test('it comes round every year, on calendar days, and on 28 February in years without a 29th', () => {
  expect(nextBirthday({ month: 5, day: 4 }, '2026-03-23')).toEqual({ date: '2026-05-04', days: 42 });
  expect(nextBirthday({ year: 1990, month: 5, day: 4 }, '2026-05-04')).toEqual({ date: '2026-05-04', days: 0, age: 36 });
  expect(nextBirthday({ year: 1990, month: 1, day: 1 }, '2026-12-31')).toEqual({ date: '2027-01-01', days: 1, age: 37 });
  expect(nextBirthday({ year: 2000, month: 2, day: 29 }, '2027-02-28')).toEqual({ date: '2027-02-28', days: 0, age: 27 });
  expect(nextBirthday({ month: 2, day: 29 }, '2027-03-01')).toEqual({ date: '2028-02-29', days: 365 });
});

test('a day in a note counts only beside the word birthday, and a party year is not a birth year', () => {
  const values = (text: string) => birthdaysIn(text, 2026).map(({ value }) => value);
  expect(values('Met on 3 June 2019.\nBirthday: 4 May 1990')).toEqual(['1990-05-04']);
  expect(values('4 May is her birthday')).toEqual(['--05-04']);
  expect(values('Birthday party on 4 May 2026')).toEqual(['--05-04']);
  expect(values('Sinh nhật 4/5')).toEqual(['--05-04']);
  expect(values('Birthday 4/5, stubborn on 6 July')).toEqual([]);
});

test('Contacts from before gain the field once, last, with everything else as it was', () => {
  // Renamed, with its own icon, in another order, with a renamed field and two fields taken away.
  const kept = contact({ name: 'Lena Ortiz', note: 'Likes tea', phone: '555 0101' });
  app.store.setCollectionIcon(CONTACTS, 'Users');
  app.store.renameCollection(CONTACTS, 'People');
  const old = [{ key: 'name', label: 'Name', type: 'text' }, { key: 'note', label: 'My notes', type: 'longtext' }, { key: 'email', label: 'Email', type: 'text' }];
  const set = (fields: object[]) => app.db.query('UPDATE collections SET fields = ? WHERE id = ?').run(JSON.stringify(fields), CONTACTS);
  const reopen = () => { app.close(); open(); return app.store.getCollection(CONTACTS); };
  set(old);
  app.db.query("DELETE FROM meta WHERE key = 'birthday_added'").run();
  const before = app.store.getRecord(kept.id);
  const after = reopen();
  expect(after).toMatchObject({ name: 'People', icon: 'Users' });
  expect(after.fields).toEqual([...old, { key: 'birthday', label: 'Birthday', type: 'text' }] as never);
  expect(app.store.getRecord(kept.id)).toEqual(before);
  expect(before.data).toMatchObject({ note: 'Likes tea', phone: '555 0101' });
  // Taken away later, it stays away. A field of the person's own is used instead of a second one.
  set(old);
  expect(reopen().fields).toEqual(old as never);
  const own = [...old, { key: 'ngay_sinh', label: 'Ngày sinh', type: 'date' }];
  set(own);
  app.db.query("DELETE FROM meta WHERE key = 'birthday_added'").run();
  expect(reopen().fields).toEqual(own as never);
});

test('a saved birthday is stored one way, and an unclear one is refused', () => {
  const person = contact({ name: 'Kofi Mensah', birthday: '4 May' });
  expect(person.data.birthday).toBe('--05-04');
  expect(() => app.store.updateRecord(person.id, { ...person.data, birthday: 'spring' })).toThrow();
  expect(app.store.updateRecord(person.id, { ...person.data, birthday: '' }).data.birthday ?? '').toBe('');
});

test('a close birthday is a next step, "not now" lasts for this year only', async () => {
  const soon = contact({ name: 'Kofi Mensah', birthday: `1990${day(5).slice(4)}` });
  const [fact] = await facts(soon.id);
  expect(fact).toMatchObject({ kind: 'birthday', date: day(5), key: `birthday:${day(5)}` });
  expect(await facts(contact({ name: 'Far', birthday: `-${day(40).slice(4)}` }).id)).toEqual([]);
  await call('POST', `/api/records/${soon.id}/guidance/dismiss`, { keys: [fact!.key] });
  app.close(); open();
  expect(await facts(soon.id)).toEqual([]);
});

test('birthdays in notes and events are only offered, and accepting one is in the history and can be undone', async () => {
  const person = contact({ name: 'Mai', note: 'Birthday: 4 May 1990' });
  const other = contact({ name: 'Mai Anh' });
  const same = event("Mai's birthday", '2026-05-04');
  event('Sinh nhật Mai Anh', '2026-08-09');
  event('Bay day trip with Mai', '2026-07-07');
  // The same day from the event adds nothing to the one with a year.
  expect((await births(person.id)).map(({ value }) => value)).toEqual(['1990-05-04']);
  expect((await births(other.id)).map(({ value, record }) => [value, record?.title])).toEqual([['--08-09', 'Sinh nhật Mai Anh']]);
  expect(app.store.getRecord(person.id).data.birthday ?? null).toBeNull();
  const base = `/api/records/${person.id}/guidance`;
  const versions = () => (app.db.query('SELECT count(*) AS n FROM record_versions WHERE record_id = ?').get(person.id) as { n: number }).n;
  const start = versions();
  const { undo } = await call<{ undo: Undo }>('POST', `${base}/apply`, { do: 'set', record: person.id, field: 'birthday', value: '1990-05-04' });
  expect(app.store.getRecord(person.id).data).toMatchObject({ birthday: '1990-05-04', note: 'Birthday: 4 May 1990' });
  expect(versions()).toBe(start + 1);
  expect(await births(person.id)).toEqual([]);
  expect(app.store.getRecord(same.id)).toEqual(same);
  await call('POST', `${base}/undo`, undo);
  expect(app.store.getRecord(person.id).data.birthday ?? null).toBeNull();
  const [again] = await births(person.id);
  await call('POST', `${base}/dismiss`, { keys: [again!.key] });
  app.close(); open();
  expect((await births(person.id)).map(({ value }) => value)).toEqual([]);
});

test('an event linked to the contact counts unless it names somebody else', async () => {
  const person = contact({ name: 'Kofi Mensah' });
  contact({ name: 'Lena Ortiz' });
  const link = (id: string) => call('POST', '/api/relationships', { sourceId: id, targetId: person.id, label: '' });
  await link(event('Birthday dinner', '2026-05-04').id);
  await link(event('Birthday of Lena Ortiz', '2026-06-06').id);
  event('Birthday dinner', '2026-07-07');
  expect((await births(person.id)).map(({ value }) => value)).toEqual(['--05-04']);
});

test('the Birthday column sorts by who is next, and contacts without one come last', () => {
  const words = { field: (field: { label: string }) => field.label } as unknown as Parameters<typeof fieldColumns>[1];
  for (const [name, offset, year] of [['In a month', 30, '1950'], ['Yesterday', -1, '1999'], ['Tomorrow', 1, '-']] as const) contact({ name, birthday: `${year}${day(offset).slice(4)}` });
  contact({ name: 'Unknown' });
  const columns = fieldColumns(app.store.getCollection(CONTACTS), words);
  const sorted = (sort: string) => sortRows(app.store.listRecords(CONTACTS).records, columns, sort, 'en').map(({ data }) => data.name);
  expect(sorted('birthday')).toEqual(['Tomorrow', 'In a month', 'Yesterday', 'Unknown']);
  expect(sorted('-birthday')).toEqual(['Yesterday', 'In a month', 'Tomorrow', 'Unknown']);
});
