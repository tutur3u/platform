import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ChatScope } from '../src/chat/types';
import type { DataQuestion, TourStop } from '../src/questions/types';
import { dispatch } from '../src/server/router';
import { byTitle, club, iso, pass, readFolder } from './data-questions-world';
import { fakeStudio } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';

let homes: ReturnType<typeof temporaryHome>[];
let app: ReturnType<typeof openApp>;
const open = () => openApp(homes[0]!.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: fakeStudio({ loaded: 32_768 }).fetcher });
beforeEach(() => {
  homes = [temporaryHome(), temporaryHome()];
  app = open();
  app.mind.configure({ ai: false });
});
afterEach(() => { app.close(); for (const { cleanup } of homes) cleanup(); });
const call = <T,>(path: string) => dispatch(app.routes, new Request(`http://localhost${path}`)) as Promise<T>;
const LIBRARY = 'mind-library';
const inChat = () => call<DataQuestion[]>(`/api/mind/questions?locale=en&collections=${LIBRARY}`);
const everywhere = () => call<DataQuestion[]>('/api/mind/questions?locale=en');
const move = (id: string) => app.db.query("UPDATE records SET collection_id = 'default-notes' WHERE id = ?").run(id);
/** What stands under an answer that rests on this record, in a chat about these datasets. */
const under = (record: string, scope: ChatScope) => {
  const id = crypto.randomUUID();
  app.db.query("INSERT INTO chat_threads (id, title, pinned, scope, provider, model, created_at, updated_at) VALUES (?, 'x', 0, ?, NULL, NULL, 1, 1)").run(id, JSON.stringify(scope));
  app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, 'What is this?', 'x', ?, 'p', 'm', 1)").run(id, id, JSON.stringify([{ id: record }]));
  return call<DataQuestion[]>(`/api/mind/questions?locale=en&turn=${id}`);
};

test('a chat about some datasets is offered only questions whose records all lie in them', async () => {
  await readFolder(app, homes[1]!.home, club());
  await pass(app);
  const bills = byTitle(app).get('Bills')!;
  const about = (list: DataQuestion[]) => list.filter(({ from }) => from.includes(bills));
  expect(await inChat()).toEqual(await everywhere());
  expect(about(await inChat()).length).toBeGreaterThan(0);
  move(bills);
  expect(about(await everywhere()).length).toBeGreaterThan(0);
  expect(about(await inChat())).toEqual([]);
  expect((await inChat()).length).toBeGreaterThan(0);
  expect((await under(bills, { kind: 'all' })).length).toBeGreaterThan(0);
  expect(await under(bills, { kind: 'collections', ids: [LIBRARY] })).toEqual([]);
});

const weekday = (at: number) => new Date(`${iso(at)}T00:00:00Z`).getUTCDay();
const days = Array.from({ length: 98 }, (_, at) => at).filter((at) => weekday(at) % 6 !== 0);
/** One file for each working day of fourteen weeks. Two people are late on Tuesdays and Thursdays, which makes 28 files. */
async function registers() {
  const people = ['Mara Quill', 'Ivo Brandt', 'Lena Osei', 'Tam Ruiz', 'Noor Falk', 'Edda Voss', 'Piet Halm', 'Runa Birk'];
  await readFolder(app, homes[1]!.home, Object.fromEntries(days.map((at) => [`days/Register ${iso(at)}.csv`, ['Day,Rower,Mark',
    ...people.map((name, index) => `${iso(at)},${name},${index < 2 && [2, 4].includes(weekday(at)) ? 'late' : 'here'}`)].join('\n')])));
  await pass(app);
}
const tuesdays = async (list: Promise<DataQuestion[]>) => (await list).find(({ text }) => text.includes('Tuesday'));

test('that also goes for the records of a question beyond those that go along with it', async () => {
  await registers();
  const { from } = (await tuesdays(inChat()))!;
  expect(from).toHaveLength(20);
  const beyond = days.filter((at) => [2, 4].includes(weekday(at))).map((at) => byTitle(app).get(`Register ${iso(at)}`)!).filter((id) => !from.includes(id));
  expect(beyond.length).toBeGreaterThan(0);
  move(beyond[0]!);
  expect(await tuesdays(everywhere())).toBeDefined();
  expect(await tuesdays(inChat())).toBeUndefined();
  expect(await tuesdays(under(from[0]!, { kind: 'all' }))).toBeDefined();
  expect(await tuesdays(under(from[0]!, { kind: 'collections', ids: [LIBRARY] }))).toBeUndefined();
});

test('a question kept from an earlier build, which may rest on more than it says, waits for a new list in such a chat', async () => {
  await registers();
  expect(await tuesdays(inChat())).toBeDefined();
  type Stored = { items: { role: string; text: string; from: string[]; rest?: string[] }[] };
  const kept = JSON.parse(app.store.getSetting('mind.questions')!) as Stored;
  app.store.setSetting('mind.questions', JSON.stringify({ ...kept, items: kept.items.map(({ rest: _rest, ...item }) => item) }));
  expect(await tuesdays(inChat())).toBeUndefined();
  expect(await tuesdays(everywhere())).toBeDefined();
  // One that rests on fewer was never cut.
  const short = kept.items.filter(({ from }) => from.length < 20).map(({ text }) => text);
  expect((await inChat()).map(({ text }) => text)).toEqual(short);
  app.store.createRecords('default-notes', [{ title: 'Tea' }], 'user');
  await pass(app);
  expect(await tuesdays(inChat())).toBeDefined();
});

test('the walk through some datasets keeps to the same rules', async () => {
  const walk = async (more = '') => (await call<TourStop[]>(`/api/mind/questions/tour?locale=en${more}`)).map(({ question }) => question);
  const limited = `&collections=${LIBRARY}`;
  await registers();
  const { from } = (await tuesdays(walk(limited)))!;
  const beyond = days.filter((at) => [2, 4].includes(weekday(at))).map((at) => byTitle(app).get(`Register ${iso(at)}`)!).find((id) => !from.includes(id))!;
  move(beyond);
  expect(await tuesdays(walk())).toBeDefined();
  expect(await tuesdays(walk(limited))).toBeUndefined();
  app.db.query('UPDATE records SET collection_id = ? WHERE id = ?').run(LIBRARY, beyond);
  expect(await tuesdays(walk(limited))).toBeDefined();
  // After a new start only what was kept is known, here as an earlier build kept it.
  type Stored = Record<'items' | 'after', { rest?: string[] }[] | undefined>;
  const kept = JSON.parse(app.store.getSetting('mind.questions')!) as Stored;
  const earlier = (items: Stored['items']) => items?.map(({ rest: _rest, ...item }) => item);
  app.store.setSetting('mind.questions', JSON.stringify({ ...kept, items: earlier(kept.items), after: earlier(kept.after) }));
  app.close();
  app = open();
  expect(await tuesdays(walk())).toBeDefined();
  expect(await tuesdays(walk(limited))).toBeUndefined();
});
