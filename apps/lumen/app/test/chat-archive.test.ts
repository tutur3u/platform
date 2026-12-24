import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { openApp } from '../src/app';
import { archivedChats } from '../src/chat/archived';
import { ChatStore } from '../src/chat/store';
import type { ChatThread } from '../src/chat/types';
import type { FindResult } from '../src/find/find';
import { ModelCatalog } from '../src/model-catalog/service';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let chats: ChatStore;
beforeEach(() => {
  data = temporaryHome();
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  chats = new ChatStore(app.store, new UsageStore(app.store.db, new ModelCatalog(data.home)));
});
afterEach(() => { app.close(); data.cleanup(); });

const call = async <T>(method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`,
  { method, headers: { 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })) as T;
const say = (id: string, question: string) => chats.append(id, { question, answer: 'Yes.', sources: [], provider: 'here', model: 'small' });
/** A chat that was last used some time ago. */
function chat(question: string, at: number) {
  const { id } = chats.create({});
  say(id, question);
  app.db.query('UPDATE chat_threads SET updated_at = ? WHERE id = ?').run(at, id);
  return id;
}
const archive = (id: string, archived = true) => call<ChatThread>('PATCH', `/api/chat/${id}`, { archived });
const away = async (q = '') => (await call<ChatThread[]>('GET', `/api/chat?q=${q}`)).filter((item) => item.archived).map(({ id }) => id);

test('archiving keeps all of a chat, its place and its pin, and a search still finds it', async () => {
  const id = chat('Where is the harbour?', 5);
  await call('PATCH', `/api/chat/${id}`, { pinned: true });
  const before = chats.detail(id);
  expect(await archive(id)).toMatchObject({ archived: true, pinned: true, updatedAt: 5 });
  expect(await away()).toEqual([id]);
  expect(await away('harbour')).toEqual([id]);
  expect((await call<FindResult>('GET', '/api/find?q=harbour')).chats).toMatchObject([{ id, archived: true }]);
  expect(chats.detail(id)).toEqual({ ...before, thread: { ...before.thread, archived: true } });
  expect((await archive(id, false)).archived).toBeUndefined();
  expect(chats.detail(id)).toEqual(before);
  expect(app.store.getSetting('chat.archived')).toBeNull();
});

test('writing in an archived chat brings it back, and a name, a pin or another model does not', async () => {
  const id = chat('Where is the harbour?', 5);
  await archive(id);
  await call('PATCH', `/api/chat/${id}`, { title: 'Harbour', pinned: true });
  await call('PATCH', `/api/chat/${id}`, { model: 'large' });
  expect(await away()).toEqual([id]);
  // Also when the answer comes within the millisecond of the last use.
  const clock = spyOn(Date, 'now').mockReturnValue(chats.get(id).updatedAt);
  try { say(id, 'And the lantern?'); } finally { clock.mockRestore(); }
  expect(await away()).toEqual([]);
  expect(app.store.getSetting('chat.archived')).toBeNull();
  // The next one that is archived takes the old note away.
  const other = chat('Which beds are free?', 6);
  await archive(other);
  expect([...archivedChats(app.store).keys()]).toEqual([other]);
});

test('Chat does not open an archived one by itself, and a deleted one leaves nothing behind', async () => {
  const [first, second, third] = [chat('One?', 5), chat('Two?', 6), chat('Three?', 7)];
  await archive(third);
  expect(chats.openChat(true, third, null).id).toBe(second);
  await archive(second);
  await call('DELETE', `/api/chat/${third}`);
  expect([...archivedChats(app.store).keys()]).toEqual([second]);
  const { token } = await call<{ token: string }>('POST', '/api/retention/preview', { category: 'chat', keep: 30 });
  await call('POST', `/api/retention/${token}/confirm`, { confirm: true });
  expect(() => chats.get(first)).toThrow('not_found');
  expect(app.store.getSetting('chat.archived')).toBeNull();
});

test('a damaged note archives nothing', async () => {
  const id = chat('One?', 5);
  for (const note of ['{', 'null', '[]', '"x"', JSON.stringify({ [id]: '5' }), JSON.stringify({ [id]: 4 })]) {
    app.store.setSetting('chat.archived', note);
    expect(await away()).toEqual([]);
  }
  expect((await archive(id)).archived).toBe(true);
});

test('a page can tell a chat without a message that ended with Lumen from one that was deleted', async () => {
  const run = async () => (await call<{ run: string }>('GET', '/api/mind/status')).run;
  const { id } = await call<ChatThread>('POST', '/api/chat', { scope: { kind: 'all' } });
  const before = (await call<{ run?: string }>('GET', `/api/chat/${id}`)).run;
  expect(before).toBe(await run());
  // One with a message stays, so it says nothing.
  expect(chats.detail(chat('When does the ferry leave?', 1)).run).toBeUndefined();
  await call('DELETE', `/api/chat/${id}`);
  await expect(call('GET', `/api/chat/${id}`)).rejects.toThrow('not_found');
  expect(await run()).toBe(before!);
  app.close();
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  expect(await run()).not.toBe(before!);
});
