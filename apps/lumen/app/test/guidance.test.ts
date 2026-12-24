import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { StoredRecord } from '../src/db/store';
import { finished, localDay } from '../src/guidance/facts';
import type { Apply, Fact, Guidance, Undo } from '../src/guidance/types';
import { Ideas } from '../src/review/ideas';
import { readRecords } from '../src/review/records';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let asked: number;
const open = () => {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  (app.generation as unknown as { workspaceText: unknown }).workspaceText = async () => { asked += 1; return { text: '{}', model: 'test' }; };
};
beforeEach(() => { data = temporaryHome(); asked = 0; open(); });
afterEach(() => { app.close(); data.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const day = (offset: number) => { const date = new Date(); date.setDate(date.getDate() + offset); return localDay(date.getTime()); };
const read = (record: { id: string }) => call<Guidance>('GET', `/api/records/${record.id}/guidance`);
const facts = async (record: { id: string }) => (await read(record)).facts.map((fact) => [fact.kind, fact.record?.title ?? fact.field]);
const dismiss = (record: { id: string }, keys: string[], restore?: boolean) => call('POST', `/api/records/${record.id}/guidance/dismiss`, { keys, restore });
const apply = async (record: { id: string }, body: Apply) => (await call<{ undo: Undo | null }>('POST', `/api/records/${record.id}/guidance/apply`, body)).undo!;
const undo = (record: { id: string }, body: Undo) => call('POST', `/api/records/${record.id}/guidance/undo`, body);
const link = (a: { id: string }, b: { id: string }, label = '') => call('POST', '/api/relationships', { sourceId: a.id, targetId: b.id, label });
const add = (collection: string, ...items: object[]) => app.store.createRecords(collection, items);
function projects() {
  return app.store.createCollection({ name: 'Projects', fields: [
    { key: 'name', label: 'Name', type: 'text' }, { key: 'status', label: 'Status', type: 'choice', options: ['active', 'done', 'Đã xong'] },
    { key: 'owner', label: 'Owner', type: 'text' }, { key: 'as_of', label: 'Correct as of', type: 'date' }, { key: 'body', label: 'Notes', type: 'longtext' },
  ] }).id;
}
const find = (list: Fact[], kind: string) => list.find((fact) => fact.kind === kind)!;

test('open linked work comes first, late before close before undated, and finished work is left out', async () => {
  const [plan] = add(projects(), { name: 'Harbour library', status: 'active' });
  const tasks = add('default-tasks', { title: 'Someday' }, { title: 'Next week', due_date: day(6) }, { title: 'Late', due_date: day(-3) },
    { title: 'Over', due_date: day(-9), done: true }, { title: 'Far', due_date: day(60) });
  for (const task of tasks) await link(task, plan!);
  expect(await facts(plan!)).toEqual([['overdue', 'Late'], ['soon', 'Next week'], ['open', 'Far'], ['open', 'Someday']]);
  const { facts: [late], questions, ids } = await read(plan!);
  expect(late).toMatchObject({ date: day(-3), field: 'due_date', task: true });
  expect(questions).toEqual(['open', 'together']);
  expect(ids[0]).toBe(plan!.id);
  // The task itself says when it is late; without a date it says nothing about itself.
  expect((await read(tasks[2]!)).facts[0]).toMatchObject({ kind: 'overdue', record: null });
  expect((await read(tasks[0]!)).facts.filter((fact) => fact.kind === 'open')).toEqual([]);
  expect(asked).toBe(0);
});

test('a passed "correct as of" day, usual empty fields and records that share links are named', async () => {
  const id = projects();
  const others = add(id, ...['Lighthouse', 'Tide clock', 'Rope store', 'Sail loft'].map((name) => ({ name, status: 'active', owner: 'Lena', as_of: day(-2) })));
  const [plan, person, place, twin] = [...add(id, { name: 'Harbour library', as_of: day(-40) }), ...add('default-contacts', { name: 'Kofi Mensah' }, { name: 'Quay seven' }),
    ...add('default-notes', { title: 'Opening speech' })];
  for (const target of [person!, place!]) { await link(plan!, target); await link(twin!, target); }
  const all = (await read(plan!)).facts;
  expect(find(all, 'stale')).toMatchObject({ date: day(-40), field: 'as_of', n: 2 });
  expect(all.filter((fact) => fact.kind === 'empty').map(({ field, n, of }) => [field, n, of])).toEqual([['status', 4, 4], ['owner', 4, 4]]);
  expect(find(all, 'near')).toMatchObject({ n: 2, record: { title: 'Opening speech' } });
  expect((await read(others[0]!)).facts.some((fact) => fact.kind === 'stale' || fact.kind === 'empty')).toBe(false);
});

test('a finished record gets no work, only what is still open around it', async () => {
  const id = projects();
  add(id, ...['A', 'B', 'C', 'D'].map((name) => ({ name, status: 'active', owner: 'Lena' })));
  for (const status of ['done', 'Đã xong']) {
    const [plan] = add(id, { name: `Archive move ${status}`, status, as_of: day(-300) });
    expect(await read(plan!)).toMatchObject({ finished: true, facts: [], questions: [] });
    const [task] = add('default-tasks', { title: 'Return keys', due_date: day(-3) });
    await link(task!, plan!);
    expect(await facts(plan!)).toEqual([['leftover', 'Return keys']]);
  }
  // Only the status field decides, never a word in the text.
  expect(finished([{ key: 'body', label: 'Notes', type: 'text' }], { body: 'done' })).toBe(false);
});

test('an empty record has nothing to say', async () => {
  const [note] = add('default-notes', { title: 'Blank' });
  expect(await read(note!)).toEqual({ insights: [], away: [], finished: false, facts: [], questions: [], ids: [note!.id], ai: null });
});

test('"not now" survives a restart and ends when the fact changes', async () => {
  const [plan] = add(projects(), { name: 'Harbour library', as_of: day(-40) });
  const [task] = add('default-tasks', { title: 'Call the caterer', due_date: day(-2) });
  await link(task!, plan!);
  const keys = (await read(plan!)).facts.map((fact) => fact.key);
  expect(keys).toHaveLength(2);
  await dismiss(plan!, keys);
  app.close(); open();
  expect((await read(plan!)).facts).toEqual([]);
  // Another change to the same records does not bring them back.
  app.store.updateRecord(task!.id, { ...app.store.getRecord(task!.id).data, details: 'Ask for Ama' });
  app.store.updateRecord(plan!.id, { ...app.store.getRecord(plan!.id).data, body: 'New notes' });
  expect((await read(plan!)).facts).toEqual([]);
  app.store.updateRecord(task!.id, { ...app.store.getRecord(task!.id).data, due_date: day(-1) });
  app.store.updateRecord(plan!.id, { ...app.store.getRecord(plan!.id).data, as_of: day(-30) });
  expect((await facts(plan!)).map(([kind]) => kind)).toEqual(['overdue', 'stale']);
  await dismiss(plan!, (await read(plan!)).facts.map((fact) => fact.key));
  await dismiss(plan!, (await read(plan!)).facts.concat({ key: `overdue:${task!.id}:${day(-1)}` } as Fact).map((fact) => fact.key), true);
  expect((await facts(plan!)).map(([kind]) => kind)).toEqual(['overdue']);
  app.store.deleteRecord(plan!.id);
  await dismiss(task!, ['x']);
  expect(app.store.getSetting(`guidance.${plan!.id}`)).toBeNull();
});

test('every accepted action can be taken back, and not after someone changed what it made', async () => {
  const [plan] = add(projects(), { name: 'Harbour library', as_of: day(-40) });
  const [stale] = (await read(plan!)).facts;
  const before = app.store.getRecord(plan!.id).data;
  const made = await apply(plan!, { do: 'task', title: 'Check the lease', due: day(3), keys: [stale!.key] });
  expect(await facts(plan!)).toEqual([['soon', 'Check the lease']]);
  await undo(plan!, made);
  expect(await facts(plan!)).toEqual([['stale', 'as_of']]);
  expect(app.store.listRecords('default-tasks').records).toEqual([]);

  const set = await apply(plan!, { do: 'set', record: plan!.id, field: 'as_of', value: day(0) });
  expect((await read(plan!)).facts).toEqual([]);
  await undo(plan!, set);
  expect(app.store.getRecord(plan!.id).data).toEqual(before);

  const [note] = add('default-notes', { title: 'Opening speech' });
  const linked = await apply(plan!, { do: 'link', target: note!.id, label: 'needs' });
  expect((await call<{ relationships: unknown[] }>('GET', `/api/records/${plan!.id}/relationships`)).relationships).toHaveLength(1);
  await undo(plan!, linked);
  expect((await call<{ relationships: unknown[] }>('GET', `/api/records/${plan!.id}/relationships`)).relationships).toEqual([]);

  const task = await apply(plan!, { do: 'task', title: 'Print invitations' }) as Undo & { do: 'task' };
  app.store.updateRecord(task.task, { ...app.store.getRecord(task.task).data, details: 'Forty of them' });
  expect(undo(plan!, task)).rejects.toMatchObject({ code: 'chat_change_added' });
  expect(app.store.getRecord(task.task).data.details).toBe('Forty of them');
  expect(apply(plan!, { do: 'set', record: plan!.id, field: 'nothing', value: 'x' })).rejects.toMatchObject({ code: 'invalid_request' });
});

test('marking a task as done and taking it back keeps its earlier status', async () => {
  const [task] = add('default-tasks', { title: 'Call', due_date: day(-1), status: 'in_progress' });
  const done = await apply(task!, { do: 'set', record: task!.id, field: 'done', value: true });
  expect(await read(task!)).toMatchObject({ finished: true, facts: [] });
  await undo(task!, done);
  expect(app.store.getRecord(task!.id).data.status).toBe('in_progress');
});

test('links waiting for review are accepted, refused and taken back in one place with the graph', async () => {
  const [a, b] = add('default-notes', { title: 'Harbour library', body: 'Opens in March' }, { title: 'Guest list', body: 'Forty people' }) as [StoredRecord, StoredRecord];
  const { records } = readRecords(app.store);
  new Ideas(app.store).add({ kind: 'connect', confidence: 'possible', source: a.id, target: b.id, label: 'is for', reason: 'The list names the library.', hashes: [records.get(a.id)!.hash, records.get(b.id)!.hash] });
  const waiting = async () => find((await read(b)).facts, 'link');
  const { key } = await waiting();
  expect(await waiting()).toMatchObject({ record: { title: 'Harbour library' }, label: 'is for', reason: 'The list names the library.' });
  const taken = await apply(b, { do: 'review', key });
  expect(await waiting()).toBeUndefined();
  await undo(b, taken);
  expect((await waiting()).key).toBe(key);
  await dismiss(a, [key]);
  expect(await waiting()).toBeUndefined();
  expect(app.mind.review.report().items).toEqual([]);
  await dismiss(a, [key], true);
  expect((await waiting()).key).toBe(key);
  await dismiss(a, [key]);
  // Refused as a link, so it is not offered as a similar record either.
  expect((await read(b)).facts.map((fact) => fact.record?.title)).not.toContain('Harbour library');
});

test('similar records come from the index that is already there', async () => {
  const [a, b] = add('default-notes', { title: 'Harbour library opening' }, { title: 'Harbour library opening party' }, { title: 'Tea' });
  expect(find((await read(a!)).facts, 'similar')).toMatchObject({ via: 'text', record: { id: b!.id } });
  await dismiss(a!, [`similar:${b!.id}`]);
  expect((await read(a!)).facts).toEqual([]);
});
