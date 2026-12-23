import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { plainTitle, rhythmOf } from '../src/domain/repeat-rhythm';
import { repeatsIn, taskTitle } from '../src/domain/repeat-words';
import { localDay } from '../src/guidance/facts';
import type { Apply, Guidance, Undo } from '../src/guidance/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
const open = () => { app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); };
beforeEach(() => { data = temporaryHome(); open(); });
afterEach(() => { app.close(); data.cleanup(); });
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const day = (offset: number) => { const date = new Date(); date.setDate(date.getDate() + offset); return localDay(date.getTime()); };
const facts = async (id: string, kind: string) => (await call<Guidance>('GET', `/api/records/${id}/guidance`)).facts.filter((fact) => fact.kind === kind);
const apply = (id: string, body: Apply) => call<{ undo: Undo }>('POST', `/api/records/${id}/guidance/apply`, body);
const undo = (id: string, body: Undo) => call('POST', `/api/records/${id}/guidance/undo`, body);
const all = (id: string) => app.store.listRecords(id).records;
const events = (title: string, offsets: number[]) => app.store.createRecords('default-events', offsets.map((offset) => ({ title, start_date: day(offset), end_date: day(offset), start_time: '09:00', end_time: '10:00' })));

const short = (days: string[], today: string) => { const found = rhythmOf(days, today); return found && [found.rule, found.next, found.missed]; };
test('steady days give a rule, with the day they usually fall on', () => {
  expect(short(['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22'], '2026-12-23')).toEqual(['FREQ=WEEKLY;BYDAY=TU', '2026-12-29', false]);
  // One came a day late and one week was left out.
  expect(short(['2026-11-10', '2026-11-17', '2026-11-25', '2026-12-01', '2026-12-15'], '2026-12-16')).toEqual(['FREQ=WEEKLY;BYDAY=TU', '2026-12-22', false]);
  expect(short(['2026-09-30', '2026-10-31', '2026-11-30', '2026-12-31'], '2027-01-02')).toEqual(['FREQ=MONTHLY;BYMONTHDAY=-1', '2027-01-31', false]);
  expect(short(['2026-09-07', '2026-10-05', '2026-11-02', '2026-12-07'], '2026-12-22')).toEqual(['FREQ=MONTHLY;BYDAY=1MO', '2027-01-04', false]);
  expect(short(['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15'], '2026-12-22')).toEqual(['FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=15', '2027-01-15', false]);
  expect(short(['2024-02-29', '2025-02-28', '2026-02-28'], '2026-12-22')).toEqual(['FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28', '2027-02-28', false]);
});

test('a missed one is named, and uneven, few or long ended days give nothing', () => {
  const monthly = ['2026-08-03', '2026-09-03', '2026-10-03', '2026-11-03'];
  expect(short(monthly, '2026-12-22')).toEqual(['FREQ=MONTHLY;BYMONTHDAY=3', '2027-01-03', true]);
  expect(short(monthly, '2026-12-05')?.[2]).toBe(false);
  expect(short(monthly, '2027-06-01')).toBeNull();
  for (const days of [['2026-12-01', '2026-12-08', '2026-12-15'], ['2026-12-01', '2026-12-02', '2026-12-09', '2026-12-20', '2026-12-22'], ['2026-12-01', '2026-12-01', '2026-12-01', '2026-12-01'], []]) expect(short(days, '2026-12-22')).toBeNull();
});

test('dates and numbers in a name do not make another thing of it', () => {
  for (const title of ['Rent March', 'Rent April 2026', 'Rent #12', 'Rent 03/2026', 'Rent']) expect(plainTitle(title)).toBe('Rent');
  expect(plainTitle('Tiền nhà tháng 3')).toBe('Tiền nhà');
  expect(plainTitle('Market day')).toBe('Market day');
  for (const title of ['2026-03-04', '12', 'May']) expect(plainTitle(title)).toBe('');
});

test('the task is named after what is done', () => {
  const title = (text: string) => taskTitle(repeatsIn(text, '2026-12-22')[0]!);
  expect(title('- Water the plants every 2 weeks.')).toBe('Water the plants');
  expect(title('Every Friday, call the harbour office')).toBe('call the harbour office');
  expect(title('Gọi cho mẹ mỗi Chủ nhật')).toBe('Gọi cho mẹ');
  expect(title('Swim every Monday')).toBe('Swim every Monday');
});

test('words in a note become a linked repeating task only when accepted, and "Not now" sticks', async () => {
  const [note] = app.store.createRecords('default-notes', [{ title: 'Office', body: 'Water the plants every 2 weeks on Tuesday. We used to do it weekly. Kofi has the biweekly key round.' }]);
  const [clear, unclear] = await facts(note!.id, 'repeat');
  expect(clear).toMatchObject({ label: 'Water the plants', value: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU' });
  expect(clear!.field).toBeUndefined();
  expect(unclear).toBeUndefined();
  expect(all('default-tasks')).toEqual([]);
  const { undo: back } = await apply(note!.id, { do: 'task', title: clear!.label!, repeat: clear!.value, keys: [clear!.key] });
  expect(all('default-tasks')[0]!.data).toMatchObject({ title: 'Water the plants', done: false, repeat: expect.stringContaining('INTERVAL=2;BYDAY=TU') });
  expect(all('default-tasks')[0]!.data.due_date).toBeTruthy();
  expect(await facts(note!.id, 'repeat')).toEqual([]);
  await undo(note!.id, back);
  expect(all('default-tasks')).toEqual([]);
  await call('POST', `/api/records/${note!.id}/guidance/dismiss`, { keys: [(await facts(note!.id, 'repeat'))[0]!.key] });
  app.close(); open();
  expect(await facts(note!.id, 'repeat')).toEqual([]);
  expect(app.store.getRecord(note!.id).data.body).toContain('every 2 weeks');
});

test('similar events show their rhythm with the days as evidence, and accepting adds one repeating event', async () => {
  const made = events('Boat check', [-77, -70, -63, -56, -49, -42]);
  const last = made.at(-1)!;
  expect(await facts(last.id, 'rhythm')).toEqual([]);
  const close = events('Team swim', [-23, -16, -9, -2]);
  const [found] = await facts(close[0]!.id, 'rhythm');
  expect(found).toMatchObject({ date: day(-2), missed: false, label: 'Team swim', record: { id: close[3]!.id } });
  expect(found!.days!.map((item) => item.date)).toEqual([-23, -16, -9, -2].map(day));
  const { undo: back } = await apply(close[0]!.id, { do: 'again', like: close[3]!.id, title: found!.label!, repeat: found!.value!, keys: [found!.key] });
  const added = all('default-events').find((event) => event.data.repeat)!;
  expect(added.data).toMatchObject({ title: 'Team swim', start_date: day(5), end_date: day(5), start_time: '09:00' });
  expect(app.store.getRecord(close[3]!.id).data.repeat ?? null).toBeNull();
  // The series says it now, on every record of that name.
  expect(await facts(close[1]!.id, 'rhythm')).toEqual([]);
  await undo(close[0]!.id, back);
  expect(all('default-events').some((event) => event.data.repeat)).toBe(false);
  expect(await facts(close[1]!.id, 'rhythm')).toHaveLength(1);
});

test('records of any dataset with a date count, a missed one is said, and the next one becomes a task', async () => {
  const id = app.store.createCollection({ name: 'Bills', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'paid_on', label: 'Paid on', type: 'date' }] }).id;
  const bills = app.store.createRecords(id, [-46, -39, -32, -25, -18].map((offset, n) => ({ name: `Kiln rent #${n + 1}`, paid_on: day(offset) })));
  const [found] = await facts(bills[4]!.id, 'rhythm');
  expect(found).toMatchObject({ label: 'Kiln rent', missed: true, date: day(-18) });
  await apply(bills[4]!.id, { do: 'again', like: bills[4]!.id, title: found!.label!, repeat: found!.value!, keys: [found!.key] });
  expect(all('default-tasks')[0]!.data).toMatchObject({ title: 'Kiln rent', due_date: day(3) });
  expect(all(id)).toHaveLength(5);
});

test('offers in chats that were answered stay answered after a restart, and can be taken back', async () => {
  const keys = async () => (await call<{ keys: string[] }>('GET', '/api/repeats/answers')).keys;
  await call('POST', '/api/repeats/answers', { keys: ['chat-1:every monday'] });
  app.close(); open();
  expect(await keys()).toEqual(['chat-1:every monday']);
  await call('POST', '/api/repeats/answers', { keys: ['chat-1:every monday'], restore: true });
  expect(await keys()).toEqual([]);
});
