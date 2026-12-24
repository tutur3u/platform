// What can be done with a chat, how Stop ends it, and what the clean-up leaves alone, while Lumen writes an answer in it. And how a new title counts for the day.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { NewTitle } from '../src/chat/new-title';
import { type ChatDetail, type ChatThread, observedChat } from '../src/chat/types';
import type { TextInput } from '../src/generate/types';
import type { RetentionPreview } from '../src/insights/retention-types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const MODEL = 'gemini-2.5-pro';
let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let calls: { provider: string; input: TextInput; end: (text: string) => void }[];

beforeEach(() => {
  data = temporaryHome();
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  calls = [];
  /** A model that says nothing until the test lets it. */
  const model = (id: string, local: boolean) => ({
    id, label: id, defaultModel: MODEL, local, ready: async () => true, generate: async () => [],
    prepareText: async () => (input: TextInput) => new Promise<string>((resolve, reject) => {
      input.still?.();
      input.signal.addEventListener('abort', () => reject(new Error('ended')), { once: true });
      calls.push({ provider: id, input, end: (text) => { input.onUsage?.({ inputTokens: 1_000, outputTokens: 100, totalTokens: 1_100 }); resolve(text); } });
    }),
  });
  const { generators } = app.generation as unknown as { generators: Map<string, object> };
  for (const [id, local] of [['google', false], ['here', true]] as const) generators.set(id, model(id, local));
  app.store.setSetting('default.ask.provider', 'google');
  app.store.setSetting('default.ask.model', MODEL);
});
afterEach(() => { app.close(); data.cleanup(); });

const call = async <T>(method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`,
  { method, headers: { 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })) as T;
const until = async (ready: () => boolean) => { for (let tries = 0; tries < 300 && !ready(); tries++) await Bun.sleep(10); expect(ready()).toBe(true); };
/** A chat that was last used long ago. */
function old(question: string) {
  const id = crypto.randomUUID();
  app.db.query("INSERT INTO chat_threads (id, title, scope, provider, model, created_at, updated_at) VALUES (?, ?, '{\"kind\":\"all\"}', ?, ?, 1, 5)").run(id, question, 'google', MODEL);
  app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, ?, 'Yes.', '[]', ?, ?, 1)").run(crypto.randomUUID(), id, question, 'google', MODEL);
  return id;
}
async function ask(id: string) {
  const at = calls.length;
  const run = crypto.randomUUID();
  const observed = observedChat(await call<ChatDetail>('GET', `/api/chat/${id}`));
  const response = await call<Response>('POST', `/api/chat/${id}/send`, { question: 'And the lantern?', provider: 'google', model: MODEL, observed, run });
  await until(() => calls.length > at);
  return {
    end: async (text: string) => { calls[at]!.end(text); await response.text(); },
    /** As the Stop button does it. */
    stop: async () => { await call('POST', `/api/chat/${id}/stop`, { run }); return await response.text(); },
    signal: calls[at]!.input.signal,
  };
}
const left = () => (app.db.query('SELECT id FROM chat_threads').all() as { id: string }[]).map(({ id }) => id).sort();
const preview = () => call<RetentionPreview>('POST', '/api/retention/preview', { category: 'chat', keep: 30 });
const confirm = (token: string) => call<{ removed: number }>('POST', `/api/retention/${token}/confirm`, { confirm: true });
const title = (id: string) => call<NewTitle>('POST', `/api/chat/${id}/title`, { locale: 'en', provider: 'google', model: MODEL });

test('while an answer is written a chat can be renamed and pinned, but not archived, limited or named by a model', async () => {
  const id = old('Where is the harbour?');
  const answer = await ask(id);
  expect(await call<ChatThread>('PATCH', `/api/chat/${id}`, { title: 'Harbour', pinned: true })).toMatchObject({ title: 'Harbour', pinned: true });
  for (const change of [{ archived: true }, { scope: { kind: 'collections', ids: ['default-tasks'] } }, { provider: 'here', model: MODEL }])
    await expect(call('PATCH', `/api/chat/${id}`, change)).rejects.toMatchObject({ code: 'generation_busy' });
  await expect(title(id)).rejects.toMatchObject({ code: 'generation_busy' });
  expect(calls).toHaveLength(1);
  await answer.end('On the hill.');
  const { thread, turns } = await call<ChatDetail>('GET', `/api/chat/${id}`);
  expect(thread).toMatchObject({ title: 'Harbour', pinned: true });
  expect(turns).toHaveLength(2);
});

test('the clean-up leaves a chat alone while an answer is written in it, and stops when one began after the count', async () => {
  const [busy, idle] = [old('Where is the harbour?'), old('Which beds are free?')];
  const { token } = await preview();
  const answer = await ask(busy);
  await expect(confirm(token)).rejects.toMatchObject({ code: 'retention_changed' });
  expect(left()).toEqual([busy, idle].sort());

  await call('PATCH', `/api/chat/${busy}`, { pinned: true });
  const now = await preview();
  expect(now).toMatchObject({ remove: 1 });
  expect(now).not.toHaveProperty('marked');
  expect((await call<{ records: { id: string }[] }>('GET', `/api/retention/${now.token}/export`)).records.map(({ id }) => id)).toEqual([idle]);
  expect((await confirm(now.token)).removed).toBe(1);
  expect(left()).toEqual([busy]);
  await answer.end('On the hill.');
  expect((await call<ChatDetail>('GET', `/api/chat/${busy}`)).turns).toHaveLength(2);
});

test('the clean-up deletes and exports only the chats it counted, also when an answer ends in one and begins in another', async () => {
  const exported = async (token: string) => (await call<{ records: { id: string }[] }>('GET', `/api/retention/${token}/export`)).records.map(({ id }) => id).sort();
  const [a, b, c] = [old('Where is the harbour?'), old('Which beds are free?'), old('Who has the key?')];
  // The first is being answered during the count, the second at "Delete": as many as before, but not the same ones.
  const first = await ask(a);
  const counted = await preview();
  expect(counted).toMatchObject({ remove: 2 });
  expect(await exported(counted.token)).toEqual([b, c].sort());
  await first.stop();
  const second = await ask(b);
  await expect(exported(counted.token)).rejects.toMatchObject({ code: 'retention_changed' });
  await expect(confirm(counted.token)).rejects.toMatchObject({ code: 'retention_changed' });
  expect(left()).toEqual([a, b, c].sort());
  await second.stop();

  // An answer that is only there while the copy is made: no copy without that chat, which "Delete" would take.
  const all = await preview();
  expect(all).toMatchObject({ remove: 3 });
  const third = await ask(a);
  await expect(exported(all.token)).rejects.toMatchObject({ code: 'retention_changed' });
  await third.stop();
  expect(await exported(all.token)).toEqual([a, b, c].sort());
  expect((await confirm(all.token)).removed).toBe(3);
  expect(left()).toEqual([]);
});

test('Stop on an answer in an archived chat leaves the chat archived, and the next answer brings it back', async () => {
  const id = old('Where is the harbour?');
  await call('PATCH', `/api/chat/${id}`, { archived: true });
  const thread = async () => (await call<ChatThread[]>('GET', '/api/chat')).find((chat) => chat.id === id);
  const answer = await ask(id);
  expect(await thread()).toMatchObject({ archived: true });
  expect(await answer.stop()).toContain('"cancelled"');
  expect(answer.signal.aborted).toBe(true);
  // Words that still come from the model go nowhere.
  calls[0]!.end('On the hill.');
  await Bun.sleep(20);
  expect(await call<object[]>('GET', '/api/answers')).toEqual([]);
  expect(await thread()).toMatchObject({ archived: true, updatedAt: 5 });
  expect((await call<ChatDetail>('GET', `/api/chat/${id}`)).turns).toHaveLength(1);

  await (await ask(id)).end('On the hill.');
  expect((await thread())?.archived).toBeFalsy();
  expect((await call<ChatDetail>('GET', `/api/chat/${id}`)).turns).toHaveLength(2);
});

test('a new title is in Usage and among the requests of the day, and the cost limit for the background does not stop it', async () => {
  const id = old('Where is the harbour?');
  // The background has used up its cost for today.
  app.mind.configure({ aiDailyUsd: 0.01 });
  app.mind.spent(null, 1);
  expect(app.mind.overCost({ provider: 'google', model: MODEL, place: 'cloud' })).toBe(true);
  const wanted = title(id);
  await until(() => calls.length === 1);
  calls[0]!.end('{"title":"Harbour"}');
  expect(await wanted).toMatchObject({ written: true, thread: { title: 'Harbour' } });
  expect(app.mind.status().ai).toMatchObject({ spent: 1, usedToday: 1 });
  expect(app.db.query('SELECT operation, provider, thread_id AS chat, total_tokens AS tokens FROM ai_usage').all())
    .toEqual([{ operation: 'process', provider: 'google', chat: id, tokens: 1_100 }]);
});
