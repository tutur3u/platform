import { afterEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { HistoryStore } from '../src/data/history';
import type { ErasePlan } from '../src/data/erase-types';
import { exportData, importData, previewImport } from '../src/domain/data-transfer';
import { REPEAT } from '../src/domain/repeat';
import { LumenError } from '../src/errors';
import { askFacts, factsForAsk } from '../src/facts/ask';
import type { RecordFacts } from '../src/facts/types';
import { type Period, periodsIn } from '../src/facts/when';
import { askContext } from '../src/generate/ask-context';
import { MISSING_CHARS, missingLine, questionLanguage, undecidedLine } from '../src/generate/ask-totals';
import { dispatch } from '../src/server/router';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { memoryKeychain, temporaryHome } from './helpers';

const done: (() => void)[] = [];
afterEach(() => { for (const close of done.splice(0).reverse()) close(); });
const FIELDS = [
  { key: 'title', label: 'Title', type: 'text' as const }, { key: 'venue', label: 'Venue', type: 'text' as const },
  { key: 'seats', label: 'Seats', type: 'number' as const }, { key: 'kind', label: 'Kind', type: 'choice' as const, options: ['open', 'closed'] },
];

function start(fields: object[] = FIELDS) {
  const home = temporaryHome();
  done.push(home.cleanup);
  const app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  done.push(() => app.close());
  const { store } = app;
  const call = async <T>(method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })) as T;
  const code = async (made: Promise<unknown>) => { try { await made; } catch (error) { if (error instanceof LumenError) return error.code; throw error; } return 'accepted'; };
  const set = store.createCollection({ name: 'Invented', fields });
  const record = (data: object = {}) => store.createRecords(set.id, [{ title: 'Opening', ...data }])[0]!.id;
  const add = (id: string, body: object) => call<RecordFacts>('POST', `/api/records/${id}/facts`, body);
  const read = (id: string) => call<RecordFacts>('GET', `/api/records/${id}/facts`);
  const act = async (id: string, value: string, body: object) => {
    const fact = (await read(id)).facts.find((item) => item.value === value)!;
    return call<RecordFacts>('POST', `/api/facts/${fact.id}`, { seen: fact.updatedAt, ...body });
  };
  const idOf = async (id: string, value: string) => (await read(id)).facts.find((item) => item.value === value)!.id;
  const save = (id: string, data: object) => store.updateRecord(id, { ...store.getRecord(id).data, ...data });
  return { app, store, set, call, code, record, add, read, act, idOf, save };
}
const short = ({ facts }: RecordFacts) => facts.map((fact) => [fact.state, fact.value, fact.trueFrom, fact.trueUntil]);

describe('a field that changes under its facts', () => {
  test('removed: an update keeps the new value and both dates', async () => {
    const { store, set, record, add, act, read } = start();
    const id = record({ venue: 'Town hall' });
    await add(id, { field: 'venue', from: '2020' });
    store.updateFields(set.id, FIELDS.filter((field) => field.key !== 'venue'));
    expect((await read(id)).facts).toMatchObject([{ field: null, label: 'Venue', state: 'current' }]);
    expect(short(await act(id, 'Town hall', { action: 'update', value: 'Library', from: '2026-01' }))).toEqual([
      ['current', 'Library', '2026-01', null], ['past', 'Town hall', '2020', '2026-01']]);
  });

  test('removed: the value kept by a person stays, also after the record is saved', async () => {
    const { store, set, record, add, act, read, idOf, save } = start();
    const id = record({ venue: 'Town hall' });
    await add(id, { field: 'venue' });
    await add(id, { label: 'Venue', value: 'Library' });
    store.updateFields(set.id, FIELDS.filter((field) => field.key !== 'venue'));
    await act(id, 'Library', { action: 'keep', over: await idOf(id, 'Town hall') });
    save(id, { title: 'Renamed' });
    expect(short(await read(id)).map(([state, value]) => [state, value])).toEqual([['current', 'Library'], ['refused', 'Town hall']]);
  });

  test('renamed or turned into long text', async () => {
    const { store, set, record, add, read, save } = start();
    const id = record({ venue: 'Town hall' });
    await add(id, { field: 'venue' });
    const venue = (change: object) => FIELDS.map((field) => field.key === 'venue' ? { ...field, ...change } : field);
    store.updateFields(set.id, venue({ label: 'Place' }));
    expect((await read(id)).facts).toMatchObject([{ field: 'venue', label: 'Place' }]);
    expect(factsForAsk(store.db, id)[0]!.fact).toBe('Place');
    store.updateFields(set.id, venue({ type: 'longtext' }));
    save(id, { venue: 'x'.repeat(15_000) });
    expect((await read(id)).facts).toMatchObject([{ field: null, value: 'Town hall', state: 'current' }]);
  });

  test('two fields with one name are two things', async () => {
    const { store, record, add, act, code, idOf } = start([FIELDS[0]!, { key: 'd1', label: 'Date', type: 'text' }, { key: 'd2', label: 'Date', type: 'text' }]);
    const id = record({ d1: 'one', d2: 'two' });
    await add(id, { field: 'd1' });
    expect((await add(id, { field: 'd2' })).facts.map((fact) => fact.disagrees)).toEqual([[], []]);
    expect(await code(act(id, 'one', { action: 'keep', over: await idOf(id, 'two') }))).toBe('fact_changed');
    expect(store.getRecord(id).data).toMatchObject({ d1: 'one', d2: 'two' });
    expect(factsForAsk(store.db, id).some((fact) => fact.state === 'not settled')).toBe(false);
  });
});

describe('who said it', () => {
  async function review(edited?: object) {
    const made = start();
    const { call, set, record, add, read, store } = made;
    const id = record({ venue: 'Town hall', kind: 'open' });
    await add(id, { field: 'venue' });
    await add(id, { field: 'kind' });
    const { input } = await call<{ input: { id: string } }>('POST', '/api/data/raw', { collectionId: set.id, source: 'text', name: 'Letter', value: '{"title":"Opening","venue":"Library","kind":"closed"}' });
    const draft = await call<{ id: string }>('POST', `/api/data/raw/${input.id}/process`, { recordId: id });
    await call('POST', `/api/data/reviews/${draft.id}/accept`, edited ? { data: edited } : {});
    const facts = (await read(id)).facts.filter((fact) => fact.state === 'current');
    return { ...made, id, input, of: (field: string) => facts.find((fact) => fact.field === field)!, version: new HistoryStore(store).latest(id)! };
  }

  test('an accepted import is named as the source, as in the history of the record', async () => {
    const { of, version, input } = await review();
    expect(version.actor).toBe('import');
    expect(of('venue')).toMatchObject({ value: 'Library', actor: 'import', model: null, sources: [{ kind: 'import', ref: input.id, title: 'Letter' }] });
  });

  test('a text a model read names the text and the model', async () => {
    const { app, call, set, record, add, read } = start();
    const id = record({ venue: 'Town hall' });
    await add(id, { field: 'venue' });
    const { input } = await call<{ input: { id: string } }>('POST', '/api/data/raw', { collectionId: set.id, source: 'text', name: 'Letter', value: 'It is in the library now.' });
    (app.generation as unknown as { workspaceText: unknown }).workspaceText = async () => ({ text: '{"fields":{"title":"Opening","venue":"Library"},"evidence":{}}', model: 'model-test', usage: null });
    const draft = await call<{ id: string }>('POST', `/api/data/raw/${input.id}/process`, { recordId: id, provider: 'google', model: 'model-test' });
    await call('POST', `/api/data/reviews/${draft.id}/accept`, {});
    expect((await read(id)).facts[0]).toMatchObject({ value: 'Library', actor: 'model', model: 'model-test', sources: [{ kind: 'import', ref: input.id }] });
  });

  test('what a person corrected in the review is theirs, and the rest is not', async () => {
    const { of } = await review({ title: 'Opening', venue: 'Harbour', kind: 'closed' });
    expect(of('venue')).toMatchObject({ value: 'Harbour', actor: 'user', sources: [{ kind: 'person', ref: null }] });
    expect(of('kind')).toMatchObject({ value: 'closed', actor: 'import', sources: [{ kind: 'import' }] });
  });

  test('restoring a version is the person, and the fact follows it', async () => {
    const { store, record, add, read, save } = start();
    const id = record({ venue: 'Town hall' });
    const history = new HistoryStore(store);
    const first = history.latest(id)!;
    await add(id, { field: 'venue' });
    store.updateRecord(id, { ...store.getRecord(id).data, venue: 'Library' }, 'some-model');
    history.restore(id, first.id);
    expect((await read(id)).facts[0]).toMatchObject({ state: 'current', value: 'Town hall', actor: 'user', model: null, sources: [{ kind: 'person' }] });
    const { undo } = history.deleteWithUndo([id]);
    history.undoDelete(undo);
    save(id, { title: 'After' });
    expect((await read(id)).facts.filter((fact) => fact.state === 'current').map((fact) => fact.value)).toEqual(['Town hall']);
  });
});

describe('what Ask is told', () => {
  const chars = (most: number) => ({ most, size: (line: string) => line.length });

  test('long facts never push their record out, and what is missing is said', async () => {
    const { store, set, record, add } = start();
    const ids = [record({ title: 'First' }), record({ title: 'Second' })];
    for (const id of ids) for (let n = 0; n < 12; n += 1) await add(id, { label: `Note ${n}`, value: `${n}`.padEnd(2_000, '"') });
    const context = (budget?: ReturnType<typeof chars>, of = ids) => askContext(store, of.map((id) => store.getRecord(id)), set.id, true, undefined, budget);
    expect(context().numbered.length).toBe(2);
    const small = context(chars(2_000), [ids[0]!]);
    expect(small.numbered.length).toBe(1);
    expect(small.missing).toEqual({ all: [1], some: [] });
    expect(small.lines[0]!.length).toBeLessThanOrEqual(2_000);
    // Room for the record and its date alone.
    const plain = small.lines[0]!.indexOf('}') + 1;
    expect(context(chars(plain), [ids[0]!]).lines[0]).not.toContain('facts');
  });

  test('every record gets a fact before one gets more, two values nobody decided stay together, and what is missing is named', async () => {
    const { store, set, record, add } = start();
    const ids = Array.from({ length: 25 }, (_, n) => record({ title: `Clinic ${n}` }));
    for (const [n, id] of ids.entries()) {
      for (const label of ['Manager', 'Opened', 'Extension']) await add(id, { label, value: `${label} of ${n}` });
      if (n > 22) await add(id, { label: 'Extension', value: `second of ${n}` });
    }
    const read = (most: number, periods: Period[] = []) => {
      const made = askContext(store, ids.map((id) => store.getRecord(id)), set.id, true, undefined, chars(most), { periods, changed: new Set() });
      expect(made.lines.join('\n').length + made.undecided.length + missingLine(made.missing).length).toBeLessThanOrEqual(most);
      // Every record with undecided values is named, also when its facts did not fit.
      expect(made.undecided).toContain('Several values, not settled: "Extension" of [24-25].');
      return { ...made, counts: made.lines.map((line) => line.split('"fact":').length - 1 - (line.includes('"second of') ? 1 : 0)) };
    };
    const { numbered, counts, lines, missing } = read(9_000);
    expect(numbered).toHaveLength(25);
    expect(counts.every((count) => count > 0)).toBe(true);
    for (const n of [23, 24]) expect(lines[n]).toMatch(new RegExp(`"value":"second of ${n}","state":"not settled".*"value":"Extension of ${n}","state":"not settled"`));
    expect([missing.all, missing.some.length > 0, counts[0]]).toEqual([[], true, 3]);
    expect(missing.some).toEqual(counts.flatMap((count, n) => count < 3 ? [n + 1] : []));

    // With almost no room for facts some records have none, and each of them is named.
    const tight = read(4_400);
    expect(tight.numbered).toHaveLength(25);
    expect(tight.missing.all).toEqual(tight.counts.flatMap((count, n) => count ? [] : [n + 1]));
    expect(tight.missing.all.length).toBeGreaterThan(5);
    // A question about a time keeps the order of the records, and names what is missing too.
    const dated = read(9_000, periodsIn('in 2024', Date.now()));
    expect(dated.counts[0]).toBe(3);
    expect(dated.missing.all.at(-1)).toBe(25);
    expect(read(60_000).missing).toEqual({ all: [], some: [] });
  });

  test('the few words an answer may repeat are in the language of the question', async () => {
    const said = ['Số máy lẻ của phòng khám Juniper Steps là bao nhiêu?', 'What is the extension of Juniper Steps?', 'Who lives in Đà Lạt with Odette Marlund?', 'Juniper Steps'];
    expect(said.map((question) => questionLanguage(question, 'en'))).toEqual(['vi', 'en', 'en', 'en']);
    // With a Vietnamese interface: typed without marks, only a name, and questions in English, also about a Vietnamese name.
    const there = ['so may le cua Juniper Steps', 'so may le cua phong kham Hac Trang la bao nhieu', 'ai la chu nha hien nay', 'Juniper Steps', 'What is the phone extension of the Wren Hollow clinic?',
      'Which clinics have more than one phone extension?', 'Who is the manager of Phòng khám Hạc Trắng now?', 'Where did Odette live in 2019?', 'Is the main office open today?'];
    expect(there.map((question) => questionLanguage(question, 'vi'))).toEqual(['vi', 'vi', 'vi', 'vi', 'en', 'en', 'en', 'en', 'en']);
    expect(['Ai in nhãn mật ong?', 'Who called Hạc Trắng today?'].map((question) => questionLanguage(question, 'vi'))).toEqual(['vi', 'en']);
    expect(questionLanguage('Can he go to Đà Lạt?', 'en')).toBe('en');
    const { store, record, add } = start();
    const id = record();
    for (const value of ['111', '222']) await add(id, { label: 'Phone', value });
    await add(id, { label: 'Host', value: 'Lena' });
    expect(askFacts(store.db, id, [], undefined, 'vi').facts).toMatchObject([{ fact: 'Phone', state: 'chưa rõ giá trị nào đúng' }, { fact: 'Phone', state: 'chưa rõ giá trị nào đúng' }, { fact: 'Host', state: 'hiện đang đúng', trueFrom: 'không rõ' }]);
    expect(undecidedLine([{ fact: 'Phone', at: 3 }], 'vi')).toContain('chưa rõ giá trị nào đúng: "Phone" of [3].');
    expect(undecidedLine([])).toBe('');
    const many = Array.from({ length: 9 }, (_, n) => ({ fact: `Name ${n}`, at: n + 1 }));
    expect(undecidedLine(many)).toMatch(/"Name 3" of \[4\]; and others\./);
  });

  test('the line about missing facts names the records as citations and stays short', () => {
    expect(missingLine({ all: [], some: [] })).toBe('');
    expect(missingLine({ all: [23, 24, 25], some: [4, 22] })).toContain('Left out: every fact of [23-25], and some facts of [4], [22].');
    const odd = Array.from({ length: 100 }, (_, n) => n * 2 + 1);
    expect(missingLine({ all: odd, some: odd.map((n) => n + 1) }).length).toBeLessThan(MISSING_CHARS + 60);
  });

  test('facts take at most half of the room, so other records still come along', async () => {
    const { store, set, record, add } = start();
    const long = record({ title: 'Long' });
    for (let n = 0; n < 12; n += 1) await add(long, { label: `Note ${n}`, value: `${n}`.padEnd(600, 'x') });
    const others = Array.from({ length: 10 }, (_, n) => record({ title: `Other ${n}`, venue: 'v'.repeat(150) }));
    expect(askContext(store, [long, ...others].map((id) => store.getRecord(id)), set.id, true, undefined, chars(6_000)).numbered.length).toBe(11);
  });

  test('a disagreement is seen before the list is cut', async () => {
    const { store, record, add } = start();
    const id = record();
    await add(id, { label: 'Phone', value: '111' });
    for (let n = 0; n < 14; n += 1) await add(id, { label: `L${n}`, value: 'v' });
    await add(id, { label: 'Phone', value: '222' });
    const { groups, facts, total } = askFacts(store.db, id);
    expect([groups.length, facts.length, total]).toEqual([12, 13, 15]);
    expect(groups[0]).toMatchObject(['222', '111'].map((value) => ({ fact: 'Phone', state: 'not settled', value })));
    // A list of values that is cut counts as something that is missing.
    for (let n = 0; n < 6; n += 1) await add(id, { label: 'Phone', value: `33${n}` });
    expect([askFacts(store.db, id).groups[0]!.length, askFacts(store.db, id).total]).toEqual([6, 16]);
  });

  test('"Both are true" ends the note, and a value not kept is not called "no longer true"', async () => {
    const { store, record, add, act, idOf } = start();
    const id = record();
    await add(id, { label: 'Phone', value: '111' });
    await add(id, { label: 'Phone', value: '222' });
    await act(id, '111', { action: 'beside', other: await idOf(id, '222') });
    expect(factsForAsk(store.db, id).map((fact) => fact.state)).toEqual(['true now', 'true now']);
    await add(id, { label: 'Phone', value: 'WRONG' });
    const kept = await act(id, '222', { action: 'keep', over: await idOf(id, 'WRONG') });
    expect(kept.facts.find((fact) => fact.value === 'WRONG')!.state).toBe('refused');
    expect(JSON.stringify(factsForAsk(store.db, id))).not.toContain('WRONG');
    // It can be taken back, or be said to have been true earlier.
    expect((await act(id, 'WRONG', { action: 'reopen' })).facts.find((fact) => fact.value === 'WRONG')!.state).toBe('current');
    await act(id, '222', { action: 'keep', over: await idOf(id, 'WRONG') });
    await act(id, 'WRONG', { action: 'dates', from: '2019', until: '2021' });
    expect(factsForAsk(store.db, id).find((fact) => fact.value === 'WRONG')).toMatchObject({ state: 'no longer true', trueUntil: '2021' });
  });

  test('a date ahead is planned, not true, and the present value still holds', async () => {
    const { store, record, add, act, read } = start();
    const id = record();
    await add(id, { label: 'Venue', value: 'Town hall' });
    await act(id, 'Town hall', { action: 'update', value: 'Library', from: '2099-01-01' });
    const said = (now?: number) => Object.fromEntries(factsForAsk(store.db, id, [], now).map((fact) => [fact.value, fact.state]));
    expect(said()).toEqual({ Library: 'not true yet', 'Town hall': 'true now' });
    expect((await read(id)).facts.map((fact) => fact.standing)).toEqual(['ahead', 'now']);
    expect(said(new Date(2099, 0, 2).getTime())).toEqual({ Library: 'true now', 'Town hall': 'no longer true' });
    // This year may have begun already.
    await add(id, { label: 'Lead', value: 'An', from: String(new Date().getFullYear()) });
    expect(said().An).toBe('true now');
  });
});

describe('changing facts', () => {
  test('a fact about a field is refused when the field changed since the person looked', async () => {
    const { record, add, code, save, read } = start();
    const id = record({ venue: 'Town hall', seats: 5 });
    save(id, { venue: 'Library' });
    expect(await code(add(id, { field: 'venue', value: 'Town hall', from: '2025-01', quote: 'Town hall since January' }))).toBe('fact_changed');
    expect((await read(id)).facts).toEqual([]);
    expect((await add(id, { field: 'venue', value: 'Library', from: '2025-01' })).facts).toMatchObject([{ value: 'Library', trueFrom: '2025-01' }]);
    expect(await code(add(id, { field: 'seats', value: '5' }))).toBe('accepted');
  });

  test('a long history never stops an update, and 500 current facts are the limit', async () => {
    const { store, record, add, act, code, read } = start();
    const id = record({ venue: 'v' });
    await add(id, { field: 'venue' });
    await add(id, { label: 'Own', value: 'a' });
    for (let n = 0; n < 510; n += 1) store.updateRecord(id, { title: 'Opening', venue: `v${n}` });
    expect(await code(act(id, 'a', { action: 'update', value: 'b' }))).toBe('accepted');
    expect((await read(id)).facts.length).toBe(513);
    const row = store.db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES (?, ?, 'x', 'y', 1, 'current', 'user', 1)");
    store.db.transaction(() => { for (let n = 0; n < 498; n += 1) row.run(`f${n}`, id); })();
    expect(await code(add(id, { label: 'One', value: 'more' }))).toBe('limit_reached');
    expect(await code(act(id, 'a', { action: 'reopen' }))).toBe('limit_reached');
  });

  test('a repeat is a stored rule, so no fact follows it', async () => {
    const { store, add, code, read } = start();
    const tasks = store.getCollection('default-tasks');
    if (!tasks.fields.some(({ key }) => key === REPEAT.key)) store.updateFields(tasks.id, [...tasks.fields, REPEAT]);
    const id = store.createRecords(tasks.id, [{ title: 'Water the plants', due_date: '2026-12-22', repeat: 'DTSTART:20261222\nRRULE:FREQ=WEEKLY' }])[0]!.id;
    expect(store.getRecord(id).data.repeat).toContain('RRULE');
    expect(await code(add(id, { field: 'repeat' }))).toBe('invalid_request');
    expect((await add(id, { field: 'due_date' })).facts).toMatchObject([{ field: 'due_date', value: '2026-12-22' }]);
    expect((await read(id)).facts).toHaveLength(1);
  });

  test('capitals can be corrected, and the dates stay', async () => {
    const { store, record, add, act, save, read } = start();
    const id = record({ venue: 'town hall' });
    await add(id, { field: 'venue', from: '2020' });
    expect(short(await act(id, 'town hall', { action: 'update', value: 'Town Hall' }))).toEqual([['current', 'Town Hall', '2020', null]]);
    expect(store.getRecord(id).data.venue).toBe('Town Hall');
    save(id, { venue: 'Town hall' });
    expect(short(await read(id))).toEqual([['current', 'Town hall', '2020', null]]);
    await add(id, { label: 'Lead', value: 'an' });
    expect((await act(id, 'an', { action: 'update', value: 'An' })).facts.map((fact) => fact.value).sort()).toEqual(['An', 'Town hall']);
  });

  test('a number written differently is one value, and an impossible one changes nothing', async () => {
    const { store, record, add, act, code, read, idOf } = start();
    const id = record({ seats: 5, kind: 'open' });
    await add(id, { field: 'seats' });
    expect(await code(act(id, '5', { action: 'update', value: '5.0' }))).toBe('fact_same');
    await add(id, { label: 'Seats', value: '007.50' });
    expect(short(await act(id, '007.50', { action: 'keep', over: await idOf(id, '5') })).map(([state, value]) => [state, value])).toEqual([['current', '7.5'], ['refused', '5']]);
    expect(store.getRecord(id).data.seats).toBe(7.5);
    await add(id, { field: 'kind' });
    await add(id, { label: 'Kind', value: 'nonsense' });
    const before = JSON.stringify([store.getRecord(id), await read(id)]);
    expect(await code(act(id, 'nonsense', { action: 'keep', over: await idOf(id, 'open') }))).toBe('invalid_record');
    expect(JSON.stringify([store.getRecord(id), await read(id)])).toBe(before);
  });

  test('of several answers at once only the first counts, and no log holds the text', async () => {
    const { app, record, add, act, code, read } = start();
    const id = record();
    await add(id, { label: 'LEAKLABEL', value: 'LEAKVALUE', quote: 'LEAKQUOTE' });
    const [fact] = (await read(id)).facts;
    const answers = await Promise.all(['a', 'b', 'c'].map((value) => code(act(id, 'LEAKVALUE', { action: 'update', value, seen: fact!.updatedAt }))));
    expect(answers.sort()).toEqual(['accepted', 'fact_changed', 'fact_changed']);
    expect(JSON.stringify(app.db.query('SELECT * FROM audit_events').all())).not.toContain('LEAK');
  });

  test('deleting for good asks again when a fact changed after the list was shown', async () => {
    const { app, call, record, add, act, code } = start();
    const id = record();
    await add(id, { label: 'Venue', value: 'Town hall' });
    const plan = () => call<ErasePlan>('GET', `/api/records/${id}/erase`);
    const { token } = await plan();
    await act(id, 'Town hall', { action: 'dates', from: '2020' });
    const erase = (value: string) => code(call('POST', `/api/records/${id}/erase`, { token: value, confirm: true }));
    expect(await erase(token)).toBe('erase_changed');
    expect(await erase((await plan()).token)).toBe('accepted');
    expect(app.db.query('SELECT (SELECT count(*) FROM facts) + (SELECT count(*) FROM fact_sources) AS n').get()).toEqual({ n: 0 });
  });
});

describe('where imported records come from', () => {
  const bulk = (id: string) => `/api/collections/${id}/records/bulk`;
  test('each record gets its own source, though its dataset has no field for it', async () => {
    const { set, call, read, store } = start();
    const made = await call<{ id: string }[]>('POST', bulk(set.id), { source: 'import', items: [{ title: 'A' }, { title: 'B' }, { title: 'C' }],
      origins: { label: 'Source', values: ['City archive', null, '  '] } });
    expect((await read(made[0]!.id)).facts).toMatchObject([{ label: 'Source', value: 'City archive', field: null, state: 'current', actor: 'import', trueFrom: null, sources: [{ kind: 'import' }] }]);
    expect((await read(made[1]!.id)).facts).toEqual([]);
    expect((await read(made[2]!.id)).facts).toEqual([]);
    expect(factsForAsk(store.db, made[0]!.id)).toMatchObject([{ fact: 'Source', value: 'City archive' }]);
  });

  test('a list that does not fit the records adds nothing, and only an import can say it', async () => {
    const { set, call, code, read, store } = start();
    const count = () => (store.db.query('SELECT count(*) AS n FROM records').get() as { n: number }).n;
    const had = count();
    for (const origins of [{ label: 'Source', values: [] }, { label: '', values: ['x'] }, { label: 'Source', values: ['x'.repeat(2_001)] }, { label: 'Source', values: ['x'], extra: 1 }, null]) {
      expect(await code(call('POST', bulk(set.id), { source: 'import', items: [{ title: 'A' }], origins }))).toBe('invalid_request');
    }
    expect(count()).toBe(had);
    const [plain] = await call<{ id: string }[]>('POST', bulk(set.id), { items: [{ title: 'A' }], origins: { label: 'Source', values: ['x'] } });
    expect((await read(plain!.id)).facts).toEqual([]);
  });

  test('1,000 rows with the longest source fit in one request', async () => {
    const { set, call, read } = start();
    const source = 'ư'.repeat(2_000);
    const made = await call<{ id: string }[]>('POST', bulk(set.id), { source: 'import', items: Array.from({ length: 1_000 }, (_, n) => ({ title: `Row ${n}` })),
      origins: { label: 'Source', values: Array.from({ length: 1_000 }, () => source) } });
    expect(made).toHaveLength(1_000);
    expect((await read(made[999]!.id)).facts[0]!.value).toBe(source);
  });

  test('a key in a source is hidden, a source never needs checking, and the full export has it', async () => {
    const made = start();
    const key = `sk-${'a1B2'.repeat(12)}`;
    const [row] = await made.call<{ id: string }[]>('POST', bulk(made.set.id), { source: 'import', items: [{ title: 'A' }], origins: { label: 'Nguồn', values: [`Archive ${key}`] } });
    made.store.db.query('UPDATE facts SET learned_at = 1').run();
    const { facts } = await made.read(row!.id);
    expect(facts[0]).toMatchObject({ label: 'Nguồn', due: false });
    expect(facts[0]!.value).not.toContain(key);
    await made.add(row!.id, { label: 'Source', value: 'typed by hand' });
    made.store.db.query('UPDATE facts SET learned_at = 1').run();
    expect((await made.read(row!.id)).facts.find((fact) => fact.value === 'typed by hand')!.due).toBe(true);
    expect(exportData(made.store).content).toContain('Archive ');
  });

  test('a source takes no room from the records of a question', async () => {
    const { set, call, store } = start();
    const body = (origins?: object) => ({ source: 'import', items: Array.from({ length: 200 }, (_, n) => ({ title: `Row ${n}`, venue: 'v'.repeat(80) })), origins });
    const count = async (origins?: object, time?: Parameters<typeof askContext>[6]) => {
      const made = await call<{ id: string }[]>('POST', bulk(set.id), body(origins));
      return askContext(store, made.map(({ id }) => store.getRecord(id)), set.id, true, undefined, undefined, time);
    };
    const plain = await count();
    expect(plain.numbered).toHaveLength(200);
    const { numbered, lines } = await count({ label: 'Source', values: Array.from({ length: 200 }, () => 'City archive, March 2026') });
    expect(numbered).toHaveLength(200);
    expect(lines[0]).toContain('City archive');
    expect(lines.join('\n').length).toBeLessThanOrEqual(40_000);
    // Neither does it when the question names a time, or when more records than the first ten go ahead. No fact stands there twice.
    const periods = [{ words: 'in March', from: '2026-03-01', until: '2026-03-31', assumed: false }];
    for (const time of [{ periods, changed: new Set<string>() }, { periods, changed: new Set<string>(), lead: 15 }, { periods: [], changed: new Set<string>(), lead: 15 }]) {
      const asked = await count({ label: 'Source', values: Array.from({ length: 200 }, () => 'City archive, March 2026') }, time);
      expect(asked.numbered).toHaveLength(200);
      expect(asked.lines.join('\n').length).toBeLessThanOrEqual(40_000);
      expect(asked.lines[0]).toContain('City archive');
      expect(asked.lines.filter((line) => line.split(' facts [').length > 2)).toEqual([]);
    }
  });

  test('a record with a linked field gets its links and its own source', async () => {
    const { store, call, read } = start();
    const people = store.createCollection({ name: 'People', fields: [{ key: 'name', label: 'Name', type: 'text' }] });
    const [lena, kofi] = store.createRecords(people.id, [{ name: 'Lena' }, { name: 'Kofi' }]);
    const jobs = store.createCollection({ name: 'Jobs', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'who', label: 'Who', type: 'relation', target: people.id }] });
    const send = (items: object[], values: (string | null)[]) => call('POST', bulk(jobs.id), { source: 'import', resolveRelations: true, items, origins: { label: 'Source', values } });
    await send([{ title: 'A', who: 'Lena, Kofi' }, { title: 'B', who: 'Nobody' }, { title: 'C', who: 'Kofi' }], ['Archive', 'Letter', null]);
    const { records } = store.listRecords(jobs.id, { limit: 10 });
    const said = await Promise.all(records.map(async ({ id, data }) => [data.title, data.who ?? '', (await read(id)).facts.map((fact) => fact.value).join()]));
    expect(said.sort()).toEqual([['A', `${lena!.id},${kofi!.id}`, 'Archive'], ['B', '', 'Letter'], ['C', kofi!.id, '']]);
    // A source that cannot be saved takes the records and links of its request back.
    store.db.run("CREATE TEMP TRIGGER stop BEFORE INSERT ON facts WHEN NEW.value = 'bad' BEGIN SELECT RAISE(ABORT, 'no'); END");
    const count = () => store.db.query('SELECT (SELECT count(*) FROM records) AS records, (SELECT count(*) FROM links) AS links, (SELECT count(*) FROM facts) AS facts').get();
    const before = count();
    await expect(send([{ title: 'D', who: 'Lena' }, { title: 'E', who: 'Lena' }], ['fine', 'bad'])).rejects.toThrow();
    expect(count()).toEqual(before);
  });

  test('a record that is refused takes the sources of the others with it', async () => {
    const { set, call, code, store } = start();
    expect(await code(call('POST', bulk(set.id), { source: 'import', items: [{ title: 'A' }, { title: 'B', seats: 'many' }], origins: { label: 'Source', values: ['x', 'y'] } }))).not.toBe('accepted');
    expect(store.db.query('SELECT count(*) AS n FROM facts').get()).toEqual({ n: 0 });
  });
});

test('a damaged list of facts that are both true stops neither the record, nor a question, nor the export', async () => {
  for (const damage of ['oops', '{}', 'null', '[1, ""]']) {
    const { store, record, add, read, act, idOf } = start();
    const id = record();
    await add(id, { label: 'Host', value: 'Ada' });
    await add(id, { label: 'Host', value: 'Bo' });
    store.db.query('UPDATE facts SET beside = ? WHERE record_id = ?').run(damage, id);
    expect((await read(id)).facts.map((fact) => fact.disagrees.length)).toEqual([1, 1]);
    expect(askFacts(store.db, id).groups).toMatchObject([[{}, {}]]);
    const other = start();
    importData(other.store, exportData(store).content, 'add');
    expect(other.store.db.query('SELECT value, beside FROM facts ORDER BY value').all()).toEqual([{ value: 'Ada', beside: '[]' }, { value: 'Bo', beside: '[]' }]);
    // Saying that both are true writes a sound list again.
    await act(id, 'Ada', { action: 'beside', other: await idOf(id, 'Bo') });
    expect((await read(id)).facts.map((fact) => fact.disagrees.length)).toEqual([0, 0]);
  }
});

describe('copies', () => {
  async function told(made: ReturnType<typeof start>) {
    const { record, add, act, idOf } = made;
    const id = record({ venue: 'Town hall', seats: 5 });
    await add(id, { field: 'venue', from: '2020', quote: 'At the town hall' });
    await act(id, 'Town hall', { action: 'update', value: 'Library', from: '2024' });
    await add(id, { label: 'Phone', value: '111', quote: 'Call 111' });
    await add(id, { label: 'Phone', value: '222' });
    await act(id, '111', { action: 'beside', other: await idOf(id, '222') });
    await add(id, { label: 'Phone', value: 'WRONG' });
    await act(id, '222', { action: 'keep', over: await idOf(id, 'WRONG') });
    return id;
  }
  const shape = ({ facts }: RecordFacts) => facts.map((fact) => [fact.state, fact.field, fact.label, fact.value, fact.trueFrom, fact.trueUntil, fact.learnedAt, fact.disagrees.length, fact.sources.map((source) => source.quote)])
    .map((row) => JSON.stringify(row)).sort();

  test('a duplicate has the facts of its original, and then goes its own way', async () => {
    const made = start();
    const id = await told(made);
    const [copy] = await made.call<{ id: string }[]>('POST', '/api/records/duplicate', { ids: [id] });
    expect(shape(await made.read(copy!.id))).toEqual(shape(await made.read(id)));
    const before = shape(await made.read(id));
    made.save(copy!.id, { venue: 'Elsewhere' });
    expect((await made.read(copy!.id)).facts.find((fact) => fact.field === 'venue' && fact.state === 'current')!.value).toBe('Elsewhere');
    expect(shape(await made.read(id))).toEqual(before);
  });

  test('a converted record brings its facts, tied to the field that took the value', async () => {
    const made = start();
    const { store, call, code, read } = made;
    const id = await told(made);
    const target = store.createCollection({ name: 'Other', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'place', label: 'Place', type: 'text' }] });
    const send = (mapping: object, ids = [id]) => call<{ records: { id: string }[] }>('POST', `/api/collections/${target.id}/convert`, { ids, mapping });
    const { records: [moved] } = await send({ name: 'title', place: 'venue' });
    const facts = (await read(moved!.id)).facts;
    expect(facts.length).toBe((await read(id)).facts.length);
    expect(facts.find((fact) => fact.value === 'Library')).toMatchObject({ field: 'place', label: 'Place', trueFrom: '2024' });
    made.store.updateRecord(moved!.id, { name: 'Opening', place: 'Harbour' });
    expect((await read(moved!.id)).facts.find((fact) => fact.value === 'Library')!.state).toBe('past');
    // Left empty there: the fact stays, by itself.
    const { records: [alone] } = await send({ name: 'title', place: null });
    expect((await read(alone!.id)).facts.find((fact) => fact.value === 'Library')).toMatchObject({ field: null, label: 'Venue', state: 'current' });
    // Everything happens or nothing does.
    const count = () => (store.db.query('SELECT (SELECT count(*) FROM records) + (SELECT count(*) FROM facts) AS n').get() as { n: number }).n;
    const had = count();
    expect(await code(send({ name: 'title' }, [id, 'nope']))).toBe('not_found');
    expect(count()).toBe(had);
  });

  test('the full export has facts, and an import reads them back without calling them the person\'s', async () => {
    const made = start();
    const id = await told(made);
    const link = made.record({ title: 'Source' });
    made.store.db.query("UPDATE fact_sources SET kind = 'record', ref = ? WHERE quote = 'Call 111'").run(link);
    made.store.db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES ('s', ?, 'Phone', 'WAITING', 1, 'suggested', 'model', 1)").run(id);
    const { content } = exportData(made.store);
    expect(content).not.toContain('WAITING');
    const other = start();
    importData(other.store, content, 'add');
    const found = other.store.db.query("SELECT DISTINCT record_id AS id FROM facts").all() as { id: string }[];
    expect(found.length).toBe(1);
    const facts = await other.read(found[0]!.id);
    expect(shape(facts)).toEqual(shape(await made.read(id)));
    expect(facts.facts.some((fact) => fact.actor === 'user' || fact.sources.some((source) => source.kind === 'person'))).toBe(false);
    expect(facts.facts.find((fact) => fact.value === '111')!.sources).toMatchObject([{ kind: 'record', title: 'Source', quote: 'Call 111' }]);
    // A record left out because it is here already keeps the facts it has here, and gets none from the file.
    const facted = () => other.store.db.query('SELECT * FROM facts ORDER BY id').all();
    await other.act(found[0]!.id, '222', { action: 'end', until: '2025' });
    const had = facted();
    expect(importData(other.store, content, 'skip')).toMatchObject({ records: 0 });
    expect(facted()).toEqual(had);
    // The field still leads its fact.
    other.save(found[0]!.id, { venue: 'Harbour' });
    expect((await other.read(found[0]!.id)).facts.find((fact) => fact.value === 'Library')!.state).toBe('past');
  });

  test('the preview says how many facts stay out, and of which records here', async () => {
    const made = start();
    const [first, second, third] = [made.record({ title: 'Opening' }), made.record({ title: 'Closing' }), made.record({ title: 'Break' })];
    for (const id of [first, second, third]) await made.add(id, { label: 'Phone', value: '111' });
    const other = start();
    const lines = (content: string) => previewImport(other.store, content).collections.filter((line) => line.name.startsWith('Invented'));
    const [all] = lines(exportData(made.store).content).slice(-1);
    // New records bring their facts, so nothing stays out.
    expect(all!.facts).toBeUndefined();
    importData(other.store, exportData(made.store).content, 'add');
    expect(lines(exportData(made.store).content).some((line) => line.facts)).toBe(false);

    await made.act(first, '111', { action: 'update', value: '222' });
    await made.add(first, { label: 'Host', value: 'Ada' });
    await made.add(second, { label: 'Host', value: 'Lena' });
    const { content } = exportData(made.store);
    const before = other.store.db.query('SELECT * FROM facts ORDER BY id').all();
    const preview = previewImport(other.store, content);
    // Opening: the new number, that the old one is over, and the host.
    expect(preview.collections.flatMap((line) => line.facts ?? [])).toEqual([{ record: 'Opening', count: 3 }, { record: 'Closing', count: 1 }]);
    // Added again as copies, the records take all of their facts along.
    expect(preview.again!.some((line) => line.facts)).toBe(false);
    importData(other.store, content, 'skip');
    expect(other.store.db.query('SELECT * FROM facts ORDER BY id').all()).toEqual(before);
    // Damaged facts are found before anything is said about them.
    expect(() => previewImport(other.store, JSON.stringify({ ...JSON.parse(content), facts: [{}] }))).toThrow('invalid_import');
    for (const texts of [en, vi]) for (const part of ['{n}', '{records}']) expect(texts['transfer.facts']).toContain(part);
  });

  test('the preview of thousands of facts that differ on one record does not take long', () => {
    const preview = (count: number) => {
      const [made, other] = [start(), start()];
      const id = made.record({ title: 'Opening' });
      importData(other.store, exportData(made.store).content, 'add');
      const [here] = other.store.db.query("SELECT id FROM records WHERE deleted = 0 AND data LIKE '%Opening%'").all() as { id: string }[];
      const fill = (store: typeof made.store, record: string, value: string) => store.db.transaction(() => {
        const row = store.db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES (?, ?, 'x', ?, 1, 'current', 'import', 1)");
        for (let n = 0; n < count; n += 1) row.run(`f${n}`, record, `${value} ${n}`);
      })();
      fill(made.store, id, 'there');
      fill(other.store, here!.id, 'here');
      const { content } = exportData(made.store);
      return () => {
        const began = performance.now();
        expect(previewImport(other.store, content).collections.flatMap((line) => line.facts ?? [])).toEqual([{ record: 'Opening', count }]);
        return performance.now() - began;
      };
    };
    // Four times the facts take about four times as long. When each was compared with every other one it was sixteen times.
    // How fast the computer is does not matter, and the best of three leaves out a pause of its own.
    const [few, many] = [preview(1_500), preview(6_000)];
    const took = [0, 1, 2].map(() => [few(), many()] as const);
    const best = (at: 0 | 1) => Math.min(...took.map((pair) => pair[at]));
    expect(best(1) / best(0)).toBeLessThan(9);
    // Every text is searched for each key this process knows, and here those are the keys of all tests before.
  }, 240_000);

  test('a fact here without a date or a source that the file has counts as left out in part', async () => {
    const made = start();
    const id = made.record({ title: 'Opening' });
    const link = made.record({ title: 'Letter' });
    await made.add(id, { label: 'Phone', value: '111', from: '2024', quote: 'Call 111' });
    made.store.db.query("UPDATE facts SET checked_at = 5000 WHERE value = '111'").run();
    made.store.db.query("INSERT INTO fact_sources (fact_id, kind, ref, added_at) SELECT id, 'record', ?, 1 FROM facts WHERE value = '111'").run(link);
    const { content } = exportData(made.store);
    const left = (change: string) => {
      const other = start();
      importData(other.store, content, 'add');
      const count = () => previewImport(other.store, content).collections.flatMap((line) => line.facts ?? []);
      expect(count()).toEqual([]);
      other.store.db.query(change).run();
      return count();
    };
    for (const change of ['UPDATE facts SET true_from = NULL', "UPDATE facts SET true_from = '2023'", 'UPDATE facts SET checked_at = NULL',
      'DELETE FROM fact_sources WHERE quote IS NOT NULL', "UPDATE fact_sources SET quote = 'Other' WHERE quote IS NOT NULL", "DELETE FROM fact_sources WHERE kind = 'record'"]) {
      expect(left(change)).toEqual([{ record: 'Opening', count: 1 }]);
    }
    // What only this place knows is not missing from it.
    expect(left("UPDATE facts SET true_until = '2030'")).toEqual([]);
  });

  test('a value marked "Not right" that stays out is counted too, unless it is marked here as well', async () => {
    const [made, other] = [start(), start()];
    const id = made.record({ title: 'Opening' });
    await made.add(id, { label: 'Host', value: 'Ada' });
    importData(other.store, exportData(made.store).content, 'add');
    await made.add(id, { label: 'Host', value: 'Bo' });
    await made.act(id, 'Ada', { action: 'keep', over: await made.idOf(id, 'Bo') });
    const count = (content: string) => previewImport(other.store, content).collections.flatMap((line) => line.facts ?? []);
    // Ada stays, and that Bo is not right is only in the file.
    expect(count(exportData(made.store).content)).toEqual([{ record: 'Opening', count: 1 }]);
    const third = start();
    importData(third.store, exportData(made.store).content, 'add');
    expect(previewImport(third.store, exportData(made.store).content).collections.flatMap((line) => line.facts ?? [])).toEqual([]);
  });

  test('an export with damaged facts is refused whole, and one without facts is read', async () => {
    const made = start();
    await told(made);
    const document = JSON.parse(exportData(made.store).content) as { facts?: Record<string, unknown>[] };
    const other = start();
    const sets = () => other.store.listCollections().length;
    const had = sets();
    const [fact, ...rest] = document.facts!;
    for (const bad of [{ ...fact, record: 'nope' }, { ...fact, trueFrom: '2026-02-31' }, { ...fact, state: 'suggested' }, { ...fact, extra: 1 }, { ...fact, id: rest[0]!.id }, { ...fact, learnedAt: 8.64e15 }]) {
      const content = JSON.stringify({ ...document, facts: [bad, ...rest] });
      expect(() => importData(other.store, content, 'add')).toThrow('invalid_import');
      // The preview says so already.
      expect(() => previewImport(other.store, content)).toThrow('invalid_import');
    }
    expect(() => importData(other.store, JSON.stringify({ ...document, facts: {} }), 'add')).toThrow('invalid_import');
    expect(sets()).toBe(had);
    delete document.facts;
    importData(other.store, JSON.stringify(document), 'add');
    expect(sets()).toBeGreaterThan(had);
  });

  test('an export with more than 500 current facts on a record comes back whole, without a key in the name of a model', async () => {
    const made = start();
    const id = made.record({ venue: 'v' });
    const row = made.store.db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, model, updated_at) VALUES (?, ?, 'x', ?, 1, 'current', 'model', 'm', 1)");
    made.store.db.transaction(() => { for (let n = 0; n < 501; n += 1) row.run(`f${n}`, id, `y${n}`); })();
    const document = JSON.parse(exportData(made.store).content) as { facts: { model: string }[] };
    const key = `sk-${'a1B2'.repeat(12)}`;
    document.facts[0]!.model = key;
    const other = start();
    importData(other.store, JSON.stringify(document), 'add');
    expect(other.store.db.query("SELECT count(*) AS n FROM facts WHERE state = 'current'").get()).toEqual({ n: 501 });
    expect(other.store.db.query('SELECT count(*) AS n FROM facts WHERE instr(model, ?)').get(key)).toEqual({ n: 0 });
  });

  test('a day it was checked cannot be put in the future', async () => {
    const { record, add, act, code } = start();
    const id = record();
    await add(id, { label: 'Own', value: 'a' });
    expect(await code(act(id, 'a', { action: 'check', undo: 9e15 }))).toBe('invalid_request');
    expect(await code(act(id, 'a', { action: 'check', undo: Date.now() - 5 }))).toBe('accepted');
  });
});
