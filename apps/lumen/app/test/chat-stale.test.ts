import { afterEach, beforeEach, expect, test } from 'bun:test';
import { ChatStore } from '../src/chat/store';
import { type ChatObservation, observedChat } from '../src/chat/types';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import type { EmbeddingService } from '../src/embeddings/service';
import { GenerationService } from '../src/generate/service';
import type { TextInput } from '../src/generate/types';
import { ModelCatalog } from '../src/model-catalog/service';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { Studio } from '../src/studio/service';
import { UsageStore } from '../src/usage/service';
import { temporaryHome } from './helpers';

const question = { provider: 'fixture', model: 'small', question: 'Review my notes' };
const reply = { ...question, answer: 'Original', sources: [] };
const scope = { kind: 'collections', ids: ['default-notes'] };
let temp: ReturnType<typeof temporaryHome>;
let store: Store;
let chats: ChatStore;
let studio: Studio;
let thread: string;
let calls: TextInput[];
let prepare: () => void;
let rank: () => void;
let duringCall: (input: TextInput) => void | Promise<void>;
let routes: ReturnType<typeof chatRoutes>;
let preparations: number;

beforeEach(() => {
  temp = temporaryHome();
  store = new Store(openDatabase(':memory:'));
  const usage = new UsageStore(store.db, new ModelCatalog(temp.home));
  // Without a record there is nothing to search or plan, and a message goes as normal chat.
  store.createRecords('default-notes', [{ title: 'Saved' }]);
  chats = new ChatStore(store, usage);
  studio = new Studio(store, () => 100);
  thread = chats.create({ scope }).id;
  calls = [];
  preparations = 0;
  prepare = () => {};
  rank = () => {};
  duringCall = () => {};
  const embeddings = { rankQuestion: async () => { rank(); return []; } } as unknown as EmbeddingService;
  routes = chatRoutes(chats, new GenerationService(store, [{
    id: 'fixture', label: 'Fixture', defaultModel: 'small', ready: async () => true, generate: async () => [],
    prepareText: async () => {
      preparations++;
      prepare();
      return async (input) => {
        calls.push(input);
        await duringCall(input);
        return 'Generated';
      };
    },
  }], {}, undefined, embeddings, usage));
});

afterEach(() => {
  store.db.close();
  temp.cleanup();
});

const observe = () => observedChat(chats.detail(thread));

function note(title: string) {
  return studio.save({ revision: studio.library().revision, title, body: 'Private text ' + title, kind: 'memory' })
    .entries.find((entry) => entry.title === title)!;
}

function select(...ids: string[]) {
  const { revision, chatRevision } = studio.choices(thread);
  return studio.select(thread, { revision, chatRevision, ids });
}

async function send(observed: ChatObservation | undefined, options: object = {}) {
  const response = await dispatch(routes, new Request(`http://localhost/api/chat/${thread}/send`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...question, observed, ...options }),
  })) as Response;
  const lines = (await response.text()).trim().split('\n');
  return JSON.parse(lines.at(-1)!);
}

test('missing observations and a wider live scope cannot start generation', async () => {
  const before = observe();
  chats.update(thread, { scope: { kind: 'all' } });
  await expect(send(undefined)).rejects.toMatchObject({ code: 'invalid_request' });
  await expect(send(before)).rejects.toMatchObject({ code: 'chat_stale', status: 409 });
  expect(preparations).toBe(0);
  expect(calls).toHaveLength(0);
});

test('addition, same-count swap and edited re-selection require fresh approval', async () => {
  const empty = observe();
  const a = note('First');
  const b = note('Second');
  select(a.id);
  const seen = observe();
  expect(seen.studio).toEqual([{ id: a.id, updatedAt: 100 }]);
  expect(JSON.stringify(chats.detail(thread))).not.toContain('Private text');
  await expect(send(empty)).rejects.toMatchObject({ code: 'chat_studio_stale', status: 409 });
  select(b.id);
  await expect(send(seen)).rejects.toThrow('chat_studio_stale');
  studio.save({ revision: studio.library().revision, kind: a.kind, title: a.title, body: 'Edited' }, a.id);
  select(a.id);
  await expect(send(seen)).rejects.toThrow('chat_studio_stale');
  expect(preparations).toBe(0);
  expect(calls).toHaveLength(0);
});

test('picker readback is bound to the saved selection even across same-count swaps', async () => {
  const a = note('First');
  const b = note('Second');
  const saved = select(a.id);
  const read = () => dispatch(routes, new Request(
    `http://localhost/api/chat/${thread}/selection?revision=${saved.chatRevision}`,
  ));
  expect(await read()).toEqual([{ id: a.id, updatedAt: a.updatedAt }]);
  select(b.id);
  await expect(read()).rejects.toMatchObject({ code: 'studio_stale', status: 409 });
});

test('revoked and deleted choices disappear without blocking the remaining selection', async () => {
  const a = note('First');
  const b = note('Second');
  const c = note('Third');
  select(a.id, b.id, c.id);
  const before = observe();
  select(b.id, c.id);
  duringCall = (input) => {
    if (input.maxOutputTokens === 800) studio.remove(b.id, studio.library().revision);
  };
  expect((await send(before, { thinking: 'research' })).type).toBe('done');
  expect(calls).toHaveLength(2);
  expect(JSON.stringify(calls[0])).not.toContain('Private text');
  const answer = JSON.stringify(calls[1]);
  expect(answer).toContain(c.body);
  expect(answer).not.toContain(a.body);
  expect(answer).not.toContain(b.body);
});

for (const stage of ['preparation', 'ranking', 'outline'] as const) {
  for (const change of ['scope', 'selection'] as const) {
    test(`reject a ${change} change during ${stage} before the next provider call`, async () => {
      const entry = note('Unseen');
      const mutate = () => {
        if (change === 'selection') select(entry.id);
        else chats.update(thread, { scope: { kind: 'all' } });
      };
      if (stage === 'preparation') prepare = mutate;
      if (stage === 'ranking') rank = mutate;
      if (stage === 'outline') duringCall = mutate;
      const result = await send(observe(), { thinking: 'research' });
      expect(result).toEqual({ type: 'error', code: change === 'selection' ? 'chat_studio_stale' : 'chat_stale' });
      expect(calls).toHaveLength(stage === 'outline' ? 1 : 0);
      expect(JSON.stringify(calls)).not.toContain(entry.body);
      expect(chats.turns(thread)).toEqual([]);
      expect(chats.detail(thread).usage.requests).toBe(calls.length);
    });
  }
}

test('a choice revoked during preparation cannot rejoin this send during ranking', async () => {
  const entry = note('Removed');
  select(entry.id);
  prepare = () => select();
  rank = () => select(entry.id);
  expect(await send(observe())).toEqual({ type: 'error', code: 'chat_studio_stale' });
  expect(calls).toHaveLength(0);
});

test('a stale regeneration cannot truncate a turn appended before submission', async () => {
  const first = chats.append(thread, reply).turns[0]!;
  const before = observe();
  const current = chats.append(thread, { ...reply, question: 'Another question' });
  await expect(send(before, { replace: first.id })).rejects.toMatchObject({ code: 'chat_stale', status: 409 });
  expect(preparations).toBe(0);
  expect(chats.turns(thread)).toEqual(current.turns);
  // A separately confirmed replacement of the observed suffix still works.
  expect((await send(observe(), { replace: first.id })).type).toBe('done');
  expect(chats.turns(thread)).toMatchObject([{ id: first.id, answer: 'Generated' }]);
});

test('same-ID regeneration advances the revision even if the clock goes backwards', async () => {
  const first = chats.append(thread, reply).turns[0]!;
  store.db.query('UPDATE chat_turns SET created_at = ? WHERE id = ?').run(Date.now() + 60_000, first.id);
  const before = observe();
  const replacement = { replace: first.id, observed: before };
  const current = chats.append(thread, { ...reply, answer: 'Newer answer' }, replacement);
  expect(current.turns[0]!.createdAt).toBe(before.latest!.createdAt + 1);
  await expect(send(before, { replace: first.id })).rejects.toThrow('chat_stale');
  expect(() => chats.append(thread, reply, replacement)).toThrow('chat_stale');
  expect(chats.turns(thread)).toEqual(current.turns);
  expect(preparations).toBe(0);
});

for (const stage of ['preparation', 'answer'] as const) {
  test(`an unseen append during ${stage} survives a competing edit`, async () => {
    const first = chats.append(thread, reply).turns[0]!;
    const append = () => { chats.append(thread, { ...reply, question: 'Unseen question' }); };
    if (stage === 'preparation') prepare = append;
    else duringCall = append;
    expect(await send(observe(), { replace: first.id, question: 'Edit' })).toEqual({ type: 'error', code: 'chat_stale' });
    expect(calls).toHaveLength(stage === 'preparation' ? 0 : 1);
    expect(chats.turns(thread)).toMatchObject([
      { id: first.id, answer: 'Original' }, { question: 'Unseen question' },
    ]);
  });
}

test('unsent drafts, settings and Studio picks stay out of storage and search', async () => {
  chats.update(thread, { pinned: true, title: 'Unsent', provider: 'fixture' });
  select(note('Private').id);
  const fresh = chats.openChat(false, thread, null);
  expect(fresh).toMatchObject({ title: '', pinned: false, provider: null, scope: { kind: 'all' } });
  expect(chats.detail(fresh.id).studio).toEqual([]);
  await expect(send(observe(), { question: '   ' })).rejects.toThrow('invalid_request');
  expect(chats.list('')).toEqual([]);
  expect(chats.list('Unsent')).toEqual([]);
  expect(store.db.query('SELECT id FROM chat_threads').all()).toEqual([]);
  expect(store.db.query('SELECT thread_id FROM studio_chats').all()).toEqual([]);
  expect(store.db.query('SELECT thread_id FROM studio_selections').all()).toEqual([]);
});

test('the first answer saves one thread with its choices and late cleanup cannot erase it', async () => {
  const memory = note('Keep');
  select(memory.id);
  const discard = () => dispatch(routes, new Request('http://localhost/api/chat/' + thread + '/draft', { method: 'DELETE' }));
  expect((await send(observe())).type).toBe('done');
  await discard();
  expect(chats.list('Review').map((item) => item.id)).toEqual([thread]);
  expect(studio.status(thread).count).toBe(1);
  chats.append(thread, { ...reply, question: 'Next' });
  expect(chats.list('')).toHaveLength(1);
  expect(chats.turns(thread).map((turn) => turn.question)).toEqual([question.question, 'Next']);
});

test('failed first append rolls back and leaving a draft is idempotent', async () => {
  expect(() => chats.append(thread, reply, { observed: observe(), replace: crypto.randomUUID() })).toThrow('not_found');
  expect(store.db.query('SELECT id FROM chat_threads').all()).toEqual([]);
  expect(chats.detail(thread).turns).toEqual([]);
  for (let i = 0; i < 2; i++) {
    await dispatch(routes, new Request('http://localhost/api/chat/' + thread + '/draft', { method: 'DELETE' }));
  }
  expect(() => chats.detail(thread)).toThrow('not_found');
  expect(chats.openChat(false, null, thread).id).not.toBe(thread);
});

test('reopening the database restores only real conversations and skips legacy blanks', () => {
  const path = temp.home + '/chat-reload.sqlite';
  const open = () => {
    const workspace = new Store(openDatabase(path));
    return { db: workspace.db, chat: new ChatStore(workspace, new UsageStore(workspace.db, new ModelCatalog(temp.home))) };
  };
  const first = open();
  let saved: string;
  let unsent: string;
  try {
    saved = first.chat.create({}).id;
    first.chat.append(saved, reply);
    unsent = first.chat.create({ title: 'Draft' }).id;
    first.db.query(`INSERT INTO chat_threads(id, scope, created_at, updated_at) VALUES (?, '{"kind":"all"}', 1, 1)`)
      .run(crypto.randomUUID());
  } finally {
    first.db.close();
  }
  const second = open();
  try {
    expect(second.chat.list('').map((item) => item.id)).toEqual([saved]);
    expect(second.chat.openChat(true, unsent, null).id).toBe(saved);
    expect(second.chat.turns(saved)[0]?.answer).toBe(reply.answer);
    expect(() => second.chat.detail(unsent)).toThrow('not_found');
  } finally {
    second.db.close();
  }
});

test('bare chat opens a fresh prompt and only reuses an untouched blank in the same tab', async () => {
  const open = async (blank: string | null = null) => dispatch(routes, new Request('http://localhost/api/chat/open', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ resume: false, last: thread, blank }),
  })) as Promise<{ id: string }>;
  const first = await open();
  expect(first.id).not.toBe(thread);
  expect((await open(first.id)).id).toBe(first.id);
  expect((await open()).id).not.toBe(first.id);
  chats.update(first.id, { scope });
  expect((await open(first.id)).id).not.toBe(first.id);
  const blank = await open();
  thread = blank.id;
  select(note('For one conversation').id);
  expect((await open(blank.id)).id).not.toBe(blank.id);
});

test('resume prefers the last viewed conversation and tolerates missing or deleted threads', () => {
  chats.append(thread, reply);
  const other = chats.create({}).id;
  chats.append(other, reply);
  expect(chats.openChat(true, thread, null).id).toBe(thread);
  const fresh = chats.openChat(false, thread, other);
  expect(fresh.id).not.toBe(thread);
  expect(fresh.id).not.toBe(other);
  chats.remove(thread);
  expect(chats.openChat(true, thread, null).id).toBe(other);
  chats.remove(other);
  expect(chats.openChat(true, thread, fresh.id).id).toBe(fresh.id);
});

test('scope review distinguishes same-titled records and omits deleted content', async () => {
  const [a, b] = store.createRecords('default-notes', [
    { title: 'Shared title', body: 'First private body' },
    { title: 'Shared title', body: 'Second private body' },
  ]);
  const titles = () => dispatch(routes, new Request('http://localhost/api/chat/' + thread + '/scope-titles'));
  expect(await titles()).toEqual([]);
  chats.update(thread, { scope: { kind: 'records', ids: [a!.id] } });
  expect(await titles()).toEqual([{ id: a!.id, title: 'Shared title', collectionId: 'default-notes' }]);
  chats.update(thread, { scope: { kind: 'records', ids: [b!.id] } });
  expect(await titles()).toEqual([{ id: b!.id, title: 'Shared title', collectionId: 'default-notes' }]);
  store.deleteRecord(b!.id);
  expect(await titles()).toEqual([{ id: b!.id, title: null, collectionId: null }]);
  expect(calls).toHaveLength(0);
});

test('a new name or a pin leaves the chat in its place, and can come while an answer is written', async () => {
  const change = (body: object) => dispatch(routes, new Request(`http://localhost/api/chat/${thread}`,
    { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  chats.append(thread, reply);
  store.db.query('UPDATE chat_threads SET updated_at = 5 WHERE id = ?').run(thread);
  chats.update(thread, { title: 'Harbour' });
  expect(chats.update(thread, { pinned: true })).toMatchObject({ title: 'Harbour', pinned: true, updatedAt: 5 });
  expect(chats.update(thread, { model: 'large' }).updatedAt).toBeGreaterThan(5);

  let refused: unknown;
  duringCall = async () => {
    await change({ title: 'Old harbour', pinned: false });
    refused = await change({ title: 'No', scope: { kind: 'all' } }).catch((error) => error.code);
  };
  expect(await send(observe())).toMatchObject({ type: 'done' });
  expect(refused).toBe('generation_busy');
  expect(chats.get(thread)).toMatchObject({ title: 'Old harbour', pinned: false, scope });
});
