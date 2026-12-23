import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { parseRepeat, writeRepeat } from '../src/domain/repeat';
import { changeOne, repeatRecord } from '../src/domain/repeat-records';
import { readRepeat } from '../src/domain/repeat-words';
import { localDay } from '../src/guidance/facts';
import { find } from '../src/find/find';
import { comingUp, occurrences } from '../src/guidance/repeats';
import type { Apply, Guidance, Undo } from '../src/guidance/types';
import { dispatch } from '../src/server/router';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { repeatChanges, repeatWords } from '../src/ui/lib/repeat-text';
import { withRepeats } from '../src/ui/routes/calendar/repeats';
import { memoryKeychain, temporaryHome } from './helpers';

const [TASKS, EVENTS] = ['default-tasks', 'default-events'];
let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
const open = () => { app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); };
beforeEach(() => { data = temporaryHome(); open(); });
afterEach(() => { app.close(); data.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const day = (offset: number) => { const date = new Date(); date.setDate(date.getDate() + offset); return localDay(date.getTime()); };
const add = (id: string, value: object) => app.store.createRecords(id, [value])[0]!;
const get = (id: string) => app.store.getRecord(id).data;
const facts = async (id: string) => (await call<Guidance>('GET', `/api/records/${id}/guidance`)).facts;
const offers = async (id: string) => (await facts(id)).filter((fact) => fact.kind === 'repeat');
const apply = (id: string, body: Apply) => call<{ undo: Undo; next?: string }>('POST', `/api/records/${id}/guidance/apply`, body);
const undo = (id: string, body: Undo) => call('POST', `/api/records/${id}/guidance/undo`, body);

/** The write boundary on its own, on a day that never moves. */
const TODAY = '2026-12-22';
const write = (id: string, value: Record<string, unknown>, previous?: Record<string, unknown>, today = TODAY) => {
  const next = { ...value } as Parameters<typeof repeatRecord>[2];
  repeatRecord(id, app.store.getCollection(id).fields, next, previous as typeof next | undefined, today);
  return next;
};
const task = (repeat: string, due_date: string | null) => write(TASKS, { title: 'Water the plants', done: false, status: 'todo', due_date, repeat });

test('a repeating task keeps its due date as the next day, and done goes on to the one after today', () => {
  const start = task('every 2 weeks', '2026-12-22');
  expect(start).toMatchObject({ due_date: '2026-12-22', repeat: 'DTSTART;VALUE=DATE:20261222\nRRULE:FREQ=WEEKLY;INTERVAL=2' });
  const next = write(TASKS, { ...start, done: true, status: 'done' }, start);
  expect(next).toMatchObject({ due_date: '2027-01-05', done: false, status: 'todo' });
  // Seven weeks late: the days in between are not caught up one by one.
  expect(write(TASKS, { ...start, done: true, status: 'done' }, start, '2027-02-10')).toMatchObject({ due_date: '2027-02-16', done: false });
  // The rule without a day of its own starts today, and one that names a day goes to that day.
  expect(task('every week', null).due_date).toBe(TODAY);
  expect(task('first Monday of the month', null).due_date).toBe('2027-01-04');
});

test('the last one of a limited repeat is really done', () => {
  let now = task('every day, 3 times', TODAY);
  const days = [now.due_date];
  for (const today of [TODAY, '2026-12-23']) { now = write(TASKS, { ...now, done: true, status: 'done' }, now, today); days.push(now.due_date); }
  expect(days).toEqual([TODAY, '2026-12-23', '2026-12-24']);
  expect(write(TASKS, { ...now, done: true, status: 'done' }, now, '2026-12-24')).toMatchObject({ done: true, due_date: '2026-12-24' });
});

test('one day is skipped or moved and the rest stays, also across a year, a leap day and a month end', () => {
  const weekly = task('every week', '2026-12-28');
  const skipped = changeOne(TASKS, weekly, { act: 'skip', at: '2026-12-28' });
  expect(skipped.due_date).toBe('2027-01-04');
  const moved = changeOne(TASKS, weekly, { act: 'move', at: '2026-12-28', to: '2026-12-30' });
  expect(moved.due_date).toBe('2026-12-30');
  expect(write(TASKS, { ...moved, done: true }, moved, '2026-12-30').due_date).toBe('2027-01-04');
  // Onto the next one, the two become one.
  expect(changeOne(TASKS, weekly, { act: 'move', at: '2026-12-28', to: '2027-01-04' })).toMatchObject({ due_date: '2027-01-04', repeat: skipped.repeat });
  // Setting another due date by hand moves only that day.
  expect(write(TASKS, { ...weekly, due_date: '2026-12-31' }, weekly).repeat).toContain('EXDATE;VALUE=DATE:20261228\nRDATE;VALUE=DATE:20261231');
  const last = task('last day of the month', '2028-01-31');
  expect(write(TASKS, { ...last, done: true }, last, '2028-01-31').due_date).toBe('2028-02-29');
  expect(() => changeOne(TASKS, weekly, { act: 'skip', at: '2026-12-29' })).toThrow();
  expect(() => write(TASKS, { ...weekly, due_date: null }, weekly)).toThrow('due date');
});

test('an event keeps its length and hours, and moving its first day starts the series there', () => {
  const event = write(EVENTS, { title: 'Camp', start_date: '2026-12-22', end_date: '2026-12-24', start_time: '09:00', end_time: '10:00', repeat: 'every month on day 5' });
  expect(event).toMatchObject({ start_date: '2027-01-05', end_date: '2027-01-07', start_time: '09:00' });
  const skipped = changeOne(EVENTS, event, { act: 'skip', at: '2027-02-05' });
  expect(skipped.start_date).toBe('2027-01-05');
  expect(skipped.repeat).toContain('EXDATE;VALUE=DATE:20270205');
  const later = write(EVENTS, { ...skipped, start_date: '2027-03-01', end_date: '2027-03-03' }, skipped);
  expect(later).toMatchObject({ start_date: '2027-03-01', end_date: '2027-03-03', repeat: 'DTSTART;VALUE=DATE:20270301\nRRULE:FREQ=MONTHLY;BYMONTHDAY=1' });
});

test('what is unclear, lunar or no repeat at all is refused, and a value from elsewhere is left alone', () => {
  for (const text of ['biweekly', 'twice a week', 'soon', 'every 0 days', 'RSCALE=CHINESE;FREQ=YEARLY']) expect(() => task(text, TODAY)).toThrow('Repeat');
  for (const text of ['rằm hằng tháng', 'mùng 1 hằng tháng', 'mùng 10 tháng 3 âm lịch hằng năm']) expect(() => task(text, TODAY)).toThrow('lunar');
  const foreign = { title: 'Old', due_date: TODAY, repeat: 'RRULE:FREQ=YEARLY;RSCALE=CHINESE' };
  expect(write(TASKS, { ...foreign, title: 'New' }, foreign)).toEqual({ ...foreign, title: 'New' });
});

test('a repeat read aloud in either language can be typed back and means the same', () => {
  const speak = (messages: Record<string, string>) => (key: string, values: Record<string, string | number> = {}) => messages[key]!.replace(/\{(\w+)\}/g, (_, name) => String(values[name]));
  for (const [language, messages] of [['en', en], ['vi', vi]] as const) { const read = [
    'FREQ=DAILY', 'FREQ=DAILY;INTERVAL=3', 'FREQ=WEEKLY;BYDAY=MO', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'FREQ=MONTHLY;BYMONTHDAY=1,15', 'FREQ=MONTHLY;BYMONTHDAY=-1',
    'FREQ=MONTHLY;BYDAY=1MO', 'FREQ=MONTHLY;BYDAY=-1FR', 'FREQ=MONTHLY;BYMONTH=3,6,9,12;BYMONTHDAY=-1', 'FREQ=YEARLY;BYMONTH=5;BYMONTHDAY=4', 'FREQ=MINUTELY;INTERVAL=90', 'FREQ=HOURLY;INTERVAL=8',
    'FREQ=WEEKLY;BYDAY=TU;COUNT=10', 'FREQ=WEEKLY;BYDAY=TU;UNTIL=20270331', 'FREQ=MONTHLY;INTERVAL=6;BYMONTHDAY=5',
  ].map((rule) => {
    const words = repeatWords(parseRepeat(rule)!, speak(messages) as Parameters<typeof repeatWords>[1], language, undefined, true);
    return [rule, words, readRepeat(words, TODAY)?.rule];
  });
  expect(read.filter(([rule, , back]) => rule !== back)).toEqual([]); }
  const repeat = parseRepeat('DTSTART;VALUE=DATE:20261222\nRRULE:FREQ=WEEKLY\nEXDATE;VALUE=DATE:20261229\nX-LUMEN-DONE:20261222')!;
  expect(repeatChanges(repeat as Parameters<typeof repeatChanges>[0], speak(en) as Parameters<typeof repeatWords>[1], 'en')).toHaveLength(2);
  expect(writeRepeat(repeat as Parameters<typeof writeRepeat>[0])).toContain('X-LUMEN-DONE:20261222');
});

test('tasks and events from before gain the field once, last, with everything else as it was', () => {
  const kept = add(TASKS, { title: 'Old task', due_date: '2026-01-05' });
  const old = [{ key: 'title', label: 'Job', type: 'text' }, { key: 'due_date', label: 'By', type: 'date' },
    { key: 'status', label: 'Status', type: 'choice', options: ['todo', 'in_progress', 'done'] }];
  const reopen = () => { app.close(); open(); return app.store.getCollection(TASKS).fields; };
  app.db.query('UPDATE collections SET fields = ? WHERE id = ?').run(JSON.stringify(old), TASKS);
  expect(reopen()).toEqual(old as never);
  app.db.query("DELETE FROM meta WHERE key = 'repeat_added.default-tasks'").run();
  const [fields, before] = [reopen(), get(kept.id)];
  expect(fields).toEqual([...old, { key: 'repeat', label: 'Repeat', type: 'text' }] as never);
  expect(before).toMatchObject({ title: 'Old task', due_date: '2026-01-05' });
  // Taken away by the person, it stays away.
  app.db.query('UPDATE collections SET fields = ? WHERE id = ?').run(JSON.stringify(old), TASKS);
  expect(reopen()).toEqual(old as never);
});

test('done, skip and move are in the history and can be taken back, also after a restart', async () => {
  const { id } = add(TASKS, { title: 'Water the plants', due_date: day(0), repeat: 'every week' });
  const first = get(id);
  const done = await apply(id, { do: 'set', record: id, field: 'done', value: true });
  expect(done.next).toBe(day(7));
  expect(get(id)).toMatchObject({ due_date: day(7), done: false });
  app.close(); open();
  await undo(id, done.undo);
  expect(get(id)).toEqual(first);
  const skip = await apply(id, { do: 'repeat', record: id, act: 'skip', at: day(0) });
  expect(get(id).due_date).toBe(day(7));
  const move = await apply(id, { do: 'repeat', record: id, act: 'move', at: day(7), to: day(9) });
  expect(get(id).due_date).toBe(day(9));
  await undo(id, move.undo);
  expect(get(id).due_date).toBe(day(7));
  await expect(undo(id, skip.undo)).rejects.toThrow();
  // No record was made for any of the days.
  expect(app.store.listRecords(TASKS).total).toBe(1);
});

test('a repeat in the words of a record is offered with its phrase, never assumed, and "Not now" sticks', async () => {
  const { id } = add(TASKS, { title: 'Water the plants', details: 'Do it every 2 weeks on Tuesday. The quarterly report is separate.' });
  const [offer, ...rest] = await offers(id);
  expect(rest).toEqual([]);
  expect(offer).toMatchObject({ reason: 'every 2 weeks on Tuesday', value: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU', field: 'repeat' });
  expect(get(id).repeat ?? null).toBeNull();
  await call('POST', `/api/records/${id}/guidance/dismiss`, { keys: [offer!.key] });
  app.close(); open();
  expect(await offers(id)).toEqual([]);
  app.store.updateRecord(id, { ...get(id), title: 'Water all the plants' });
  expect(await offers(id)).toEqual([]);
  app.store.updateRecord(id, { ...get(id), details: 'Do it every 3 weeks on Tuesday.' });
  const [changed] = await offers(id);
  await apply(id, { do: 'set', record: id, field: 'repeat', value: changed!.value!, keys: [changed!.key] });
  expect(String(get(id).repeat)).toContain('INTERVAL=3');
  expect(await offers(id)).toEqual([]);
});

test('unclear and lunar words ask, and a record with a date says which day "monthly" is', async () => {
  const ask = async (details: string, due_date: string | null = null) => { const [fact] = await offers(add(TASKS, { title: 'Pump', details, due_date }).id); return [fact?.ask, fact?.value, fact?.options?.length]; };
  expect(await ask('Check it biweekly')).toEqual(['meaning', undefined, 2]);
  expect(await ask('Kiểm tra hằng tháng')).toEqual(['day', 'FREQ=MONTHLY', undefined]);
  expect(await ask('Kiểm tra hằng tháng', '2027-01-15')).toEqual([undefined, 'FREQ=MONTHLY', undefined]);
  // From the 31st it could be that day or the last one of each month.
  expect(await ask('Kiểm tra hằng tháng', '2027-01-31')).toEqual(['meaning', undefined, 2]);
  expect((await ask('Cúng rằm hằng tháng'))[0]).toBe('lunar');
  expect((await ask('Thắp hương mùng 1 hằng tháng'))[0]).toBe('solar');
  expect(await ask('We used to meet weekly')).toEqual([undefined, undefined, undefined]);
  expect(await offers(add('default-notes', { title: 'Every Monday' }).id)).toEqual([]);
});

test('the calendar gets every day of a range, Home gets each repeat once, and very short repeats stay quiet', async () => {
  add(EVENTS, { title: 'Swim', start_date: day(1), end_date: day(1), repeat: 'every week' });
  add(EVENTS, { title: 'Stretch', start_date: day(0), end_date: day(0), start_time: '09:00', end_time: '09:10', repeat: 'every 90 minutes' });
  add(TASKS, { title: 'Bins', due_date: day(-3), repeat: 'every week' });
  const born = new Date(); born.setDate(born.getDate() + 5);
  add('default-contacts', { name: 'Ama', birthday: `--${localDay(born.getTime()).slice(5)}` });
  const { items } = await call<{ items: Parameters<typeof withRepeats>[1] }>('GET', `/api/repeats?from=${day(0)}&to=${day(14)}`);
  const of = (title: string) => items.filter((item) => item.title === title).map((item) => item.day);
  expect(of('Swim')).toEqual([day(1), day(8)]);
  expect(of('Bins')).toEqual([day(4), day(11)]);
  expect(of('Ama')).toEqual([day(5)]);
  expect(of('Stretch')).toHaveLength(15);
  expect(occurrences(app.store, day(-7), day(-1)).map((item) => item.title)).toEqual(['Bins']);
  expect(comingUp(app.store, day(0), 14).map((item) => item.title)).toEqual(['Swim', 'Ama']);
  const { steps, themes } = await call<{ steps: { kind: string; title: string }[]; themes: { label: string }[] }>('GET', '/api/mind/overview');
  // The stored codes are no topic, and no line in search either.
  expect(themes.filter(({ label }) => /DTSTART|RRULE|FREQ|DATE/.test(label))).toEqual([]);
  expect(find(app.store, 'freq').records).toEqual([]);
  expect(find(app.store, 'ama').records[0]).not.toHaveProperty('text');
  expect(steps.filter(({ kind }) => kind === 'repeat' || kind === 'birthday').map(({ title }) => title).sort()).toEqual(['Ama', 'Swim']);
  const events = app.store.listRecords(EVENTS).records as unknown as Parameters<typeof withRepeats>[0];
  const rows = withRepeats(events, items);
  expect(rows.filter((row) => row.data.title === 'Swim').map(({ at }) => at)).toEqual([day(1), day(8)]);
  expect(app.store.listRecords(EVENTS).total).toBe(2);
  await expect(call('GET', `/api/repeats?from=${day(0)}&to=${day(300)}`)).rejects.toThrow();
});

test('a close repeating event is named on its own page, and an exported record brings its repeat back', async () => {
  const { id } = add(EVENTS, { title: 'Swim', start_date: day(-14), end_date: day(-14), repeat: 'every week' });
  expect((await facts(id)).find((fact) => fact.kind === 'repeats')).toMatchObject({ date: day(0) });
  await apply(id, { do: 'repeat', record: id, act: 'skip', at: day(0) });
  expect((await facts(id)).find((fact) => fact.kind === 'repeats')).toMatchObject({ date: day(7) });
  const again = add(EVENTS, { ...get(id), title: 'Copy' });
  expect(get(again.id).repeat).toBe(get(id).repeat);
});
