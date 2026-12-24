import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { Field } from '../src/domain/fields';
import { localDay } from '../src/guidance/facts';
import type { DataQuestion } from '../src/questions/types';
import { dayIn } from '../src/questions/words';
import { dispatch } from '../src/server/router';
import { answerTo, club, isAsking, pass, readFolder } from './data-questions-world';
import { chunk, fakeStudio, MODEL, sse } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';

const TASKS = 'default-tasks';
const day = (n: number) => localDay(Date.now() + n * 86_400_000);
const DUE = `Which tasks are due by ${dayIn('en', day(6))}?`;
let homes: ReturnType<typeof temporaryHome>[];
let app: ReturnType<typeof openApp>;
let studio: ReturnType<typeof fakeStudio>;
beforeEach(() => {
  homes = [temporaryHome(), temporaryHome()];
  studio = fakeStudio({ loaded: 32_768, answer: (body) => sse(chunk({ role: 'assistant', content: JSON.stringify(answerTo(body, () => ({ questions: [{ role: 'surprise', n: [1], text: 'Which of these lines needs a second look?' }] }))) }), chunk({}, 'stop'), 'data: [DONE]\n\n') });
  app = openApp(homes[0]!.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: studio.fetcher });
  app.store.setSetting('default.ask.provider', 'lmstudio'); app.store.setSetting('default.ask.model', MODEL);
  app.mind.configure({ ai: false });
});
afterEach(() => { app.close(); for (const { cleanup } of homes) cleanup(); });
const call = <T,>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as Promise<T>;
const shown = (more = '') => call<DataQuestion[]>('GET', `/api/mind/questions?locale=en${more}`);
const texts = async (more = '') => (await shown(more)).map(({ text }) => text);
const add = (records: Record<string, string | boolean>[], collection = TASKS) => app.store.createRecords(collection, records, 'user').map(({ id }) => id);

test('what is due in the next seven days is asked first, and rests on just those entries', async () => {
  const [soon, last] = add([{ title: 'Order cups', due_date: day(0), status: 'todo' }, { title: 'Oil the door', due_date: day(6), status: 'in_progress' }, { title: 'Paint the boat', due_date: day(7), status: 'todo' },
    { title: 'Call the harbour', due_date: day(-1), status: 'todo' }, { title: 'Wash the sails', due_date: day(2), status: 'done' }, { title: 'Mend the net', due_date: day(2), status: 'todo', done: true }]);
  await readFolder(app, homes[1]!.home, club());
  await pass(app);
  const list = await shown();
  expect(list[0]!.text).toBe(DUE);
  expect(list[0]!.from.toSorted()).toEqual([soon!, last!].toSorted());
  expect(list.length).toBeGreaterThan(2);
  expect(studio.state.chats).toHaveLength(0);
});

test('what is open is asked only where a status says so and something was finished already', async () => {
  const fields = [{ key: 'name', label: 'Name', type: 'text' }, { key: 'status', label: 'Status', type: 'choice', options: ['Planned', 'Done'] }] as Field[];
  const repairs = app.store.createCollection({ name: 'Boat repairs', fields } as never).id;
  const plain = app.store.createCollection({ name: 'Boats', fields: [fields[0]!] } as never).id;
  add([{ name: 'Heron, due tomorrow, still open' }, { name: 'Otter, not done' }, { name: 'Swift, done' }], plain);
  const open = add([{ name: 'Heron', status: 'Planned' }, { name: 'Otter', status: 'Planned' }], repairs);
  await pass(app);
  expect(await texts()).toEqual([]);
  add([{ name: 'Swift', status: 'Done' }], repairs);
  await pass(app);
  expect(await texts()).toEqual(['What is still open in “Boat repairs”?']);
  expect((await shown())[0]!.from.toSorted()).toEqual(open.toSorted());
  expect(await texts('&collections=default-tasks')).toEqual([]);
});

test('one that was asked, taken away, finished or deleted is gone, and another week brings a new one', async () => {
  const ids = add([{ title: 'Order cups', due_date: day(1), status: 'todo' }, { title: 'Oil the door', due_date: day(2), status: 'todo' }]);
  await pass(app);
  const [due] = await shown();
  expect(due!.text).toBe(DUE);
  await call('POST', '/api/mind/questions', { remove: due!.id });
  await pass(app);
  expect(await texts()).toEqual([]);
  await call('POST', '/api/mind/questions', { restore: due!.id });
  expect(await texts()).toEqual([DUE]);
  // A question of last week about other tasks is no reason to hold this one back.
  app.db.query("INSERT INTO chat_threads (id, title, pinned, scope, provider, model, created_at, updated_at) VALUES ('c', '', 0, '{\"kind\":\"all\"}', NULL, NULL, 1, 1)").run();
  const ask = (text: string) => app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, 'c', (SELECT count(*) + 1 FROM chat_turns), ?, 'x', '[]', 'p', 'm', 1)").run(text, text);
  ask(`Which tasks are due by ${dayIn('en', day(-1))}?`);
  app.store.updateRecord(ids[0]!, { title: 'Order cups', due_date: day(1), status: 'done' });
  expect(await texts()).toEqual([]);
  await pass(app);
  expect((await shown())[0]).toMatchObject({ text: DUE, from: [ids[1]!] });
  ask(DUE);
  expect(await texts()).toEqual([]);
});

test('a model is never sent what is due or open, and it stands beside what the model worded', async () => {
  add([{ title: 'Order cups for the harbour party', due_date: day(1), status: 'todo' }]);
  await readFolder(app, homes[1]!.home, club());
  await call('PUT', '/api/mind/settings', { ai: true, aiDaily: 100 });
  await call('PUT', '/api/mind/settings', { aiQuestions: true });
  for (let at = 0; at < 4; at += 1) await pass(app);
  const asks = studio.state.chats.filter(isAsking);
  expect(asks).toHaveLength(1);
  expect(JSON.stringify(asks)).not.toMatch(/harbour party|"kind\\*":\\*"(?:due|open)/);
  expect((await texts())[0]).toBe(DUE);
  add([{ title: 'Oil the door', due_date: day(2), status: 'todo' }]);
  await pass(app);
  expect((await shown())[0]!.from).toHaveLength(2);
  expect(studio.state.chats.filter(isAsking)).toHaveLength(1);
});
