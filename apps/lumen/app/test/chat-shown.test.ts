import { afterEach, beforeEach, expect, test } from 'bun:test';
import { ChatStore } from '../src/chat/store';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import type { GenerationService } from '../src/generate/service';
import { ModelCatalog } from '../src/model-catalog/service';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { aboutLinks } from '../src/ui/lib/cited-links';
import { UsageStore } from '../src/usage/service';
import { temporaryHome } from './helpers';

let temp: ReturnType<typeof temporaryHome>;
let store: Store;
let chats: ChatStore;
let thread: string;
let turn: string;
const reply = { question: 'Which sites are left?', provider: 'fixture', model: 'small', answer: 'Two', sources: [] };
const activity = { mode: 'standard' as const, steps: [{ kind: 'complete' as const, elapsedMs: 5 }] };

beforeEach(() => {
  temp = temporaryHome();
  store = new Store(openDatabase(':memory:'));
  chats = new ChatStore(store, new UsageStore(store.db, new ModelCatalog(temp.home)));
  thread = chats.create({}).id;
  turn = chats.append(thread, { ...reply, activity }).turns[0]!.id;
});
afterEach(() => { store.db.close(); temp.cleanup(); });

const put = (body: unknown, id = turn, chat = thread) => dispatch(chatRoutes(chats, {} as GenerationService), new Request(`http://localhost/api/chat/${chat}/turns/${id}/shown`,
  { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
const first = () => chats.detail(thread).turns[0]!;

test('what was opened or closed in an answer is remembered with it, and changes nothing else', async () => {
  const before = chats.detail(thread);
  await put({ item: 'map', open: true });
  await put({ item: 'table-120', open: false });
  await put({ item: 'map', open: false });
  expect(first().shown).toEqual({ map: false, 'table-120': false });
  expect(first().activity).toEqual(activity);
  expect(chats.detail(thread).thread).toEqual(before.thread);
  // An answer without steps still has none.
  const bare = chats.append(thread, reply).turns[1]!;
  await put({ item: 'map', open: true }, bare.id);
  expect(chats.detail(thread).turns[1]).toEqual({ ...bare, shown: { map: true } });
});

test('an answer without steps is stored so that an older build can read it, also one stored without them before', async () => {
  const stored = (id: string) => JSON.parse((store.db.query('SELECT activity FROM chat_turns WHERE id = ?').get(id) as { activity: string }).activity);
  const without = store.db.query("SELECT count(*) AS n FROM chat_turns WHERE CASE WHEN json_valid(activity) THEN json_type(activity, '$.steps') IS NULL ELSE 0 END");
  const [bare, early] = [1, 2].map((at) => chats.append(thread, reply).turns[at]!);
  await put({ item: 'table-0', open: false }, bare!.id);
  expect(stored(bare!.id)).toEqual({ mode: 'standard', steps: [], shown: { 'table-0': false } });
  expect(without.get()).toEqual({ n: 0 });
  // The first builds that remembered this stored nothing else.
  store.db.query('UPDATE chat_turns SET activity = ? WHERE id = ?').run('{"shown":{"map":true}}', early!.id);
  expect(without.get()).toEqual({ n: 1 });
  expect(chats.detail(thread).turns[2]).toEqual({ ...early!, shown: { map: true } });
  await put({ item: 'table-0', open: false }, early!.id);
  expect(stored(early!.id)).toEqual({ mode: 'standard', steps: [], shown: { map: true, 'table-0': false } });
  expect(chats.detail(thread).turns[2]).toEqual({ ...early!, shown: { map: true, 'table-0': false } });
  expect(without.get()).toEqual({ n: 0 });
  // What an answer had stays, also without a step.
  store.db.query('UPDATE chat_turns SET activity = ? WHERE id = ?').run('{"mode":"summary","steps":[],"summary":"Read two"}', bare!.id);
  await put({ item: 'map', open: true }, bare!.id);
  expect(chats.detail(thread).turns[1]!.activity).toEqual({ mode: 'summary', steps: [], summary: 'Read two' });
});

test('it goes with a new answer and with the chat', async () => {
  await put({ item: 'map', open: true });
  chats.append(thread, { ...reply, answer: 'Three', activity }, { observed: { scope: { kind: 'all' }, studio: [], latest: { id: turn, createdAt: first().createdAt } }, replace: turn });
  expect(first().id).toBe(turn);
  expect(first().shown).toBeUndefined();
  await put({ item: 'file-rarely-seen-id', open: true });
  chats.remove(thread);
  const left = store.db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%'").all() as { name: string }[];
  for (const { name } of left) expect(JSON.stringify(store.db.query(`SELECT * FROM "${name}"`).all())).not.toContain('rarely-seen-id');
});

test('only a short plain name of something in this chat is taken, and not without end', async () => {
  for (const body of [{ item: 'map' }, { item: 'map', open: 1 }, { item: '', open: true }, { item: '__proto__', open: true }, { item: 'a b', open: true }, { item: 'x'.repeat(81), open: true }, { item: 'map', open: true, more: 1 }])
    await expect((async () => put(body))()).rejects.toThrow('invalid_request');
  const other = chats.create({}).id;
  chats.append(other, reply);
  await expect((async () => put({ item: 'map', open: true }, turn, other))()).rejects.toThrow('not_found');
  await expect((async () => put({ item: 'map', open: true }, 'none'))()).rejects.toThrow('not_found');
  for (let at = 0; at < 130; at++) chats.show(thread, turn, { item: `table-${at}`, open: false });
  expect(Object.keys(first().shown!)).toHaveLength(100);
  expect(first().shown!['table-129']).toBe(false);
});

test('a map is open from the start only for a question about connections', () => {
  const source = (id: string, title: string, linked = false) => ({ id, title, linked });
  const sources = [source('a', 'Rạch Lụa'), source('b', 'Sensor Trial'), source('c', 'Maren'), source('d', 'Alone')];
  const edges = [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }];
  expect(aboutLinks('How does Maren know RẠCH LỤA?', sources, edges)).toBe(true);
  expect(aboutLinks('What is new at Rạch Lụa?', sources, edges)).toBe(false);
  // Named, but not connected with each other; and only part of a word.
  expect(aboutLinks('Are Maren and Alone the same?', sources, edges)).toBe(false);
  expect(aboutLinks('Is Marenka at Rạch Lụa?', sources, edges)).toBe(false);
  // Two records of one name are not two that were named.
  expect(aboutLinks('Who is Maren?', [...sources, source('e', 'Maren')], [...edges, { source: 'e', target: 'c' }])).toBe(false);
  // Half of what is cited was only found by following links.
  expect(aboutLinks('What else?', [source('a', 'One'), source('b', 'Two'), source('c', 'Three', true), source('d', 'Four', true)], edges)).toBe(true);
  expect(aboutLinks('What else?', [source('a', 'One'), source('b', 'Two'), source('c', 'Three', true)], edges)).toBe(false);
});
