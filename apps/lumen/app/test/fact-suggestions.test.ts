import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import type { RecordFacts } from '../src/facts/types';
import type { MindEvent, NextStep } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

type Text = { n: number; facts: number[]; title: string; text: string };
type Asked = { provider: string; system: string; prompt: string; still?: () => void; kept?: () => void };
type Item = { text?: number; fact?: number; says: string; value?: string; date?: string; quote: string };
let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let asked: Asked[];
let reply: (texts: Text[], request: Asked) => Item[] | string | Promise<Item[]>;

beforeEach(() => {
  data = temporaryHome();
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  asked = [];
  reply = () => [];
  (app.generation as unknown as { workspaceText: unknown }).workspaceText = async (request: Asked) => {
    if (!request.system.startsWith('You compare new texts')) return { text: '{"summary":"x","questions":[],"steps":[],"suggestions":[]}', model: 'test' };
    asked.push(request);
    const items = await reply(textsOf(request.prompt), request);
    return { text: typeof items === 'string' ? items : JSON.stringify({ items: items.map((item) => ({ text: 1, fact: 1, value: '', date: '', ...item })) }), model: 'model-test' };
  };
  const set = (key: string, value: string) => app.store.setSetting(key, value);
  set('default.ask.provider', 'google');
  set('default.ask.model', 'gemini-test');
  app.mind.configure({ ai: true });
});
afterEach(() => { app.close(); data.cleanup(); });

const textsOf = (prompt: string) => prompt.split('\n\nTexts:\n')[1]!.split('\n').map((line) => JSON.parse(line) as Text);
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const refused = async (path: string, body: unknown) => {
  try { await call('POST', path, body); } catch (error) { if (error instanceof LumenError) return error.code; throw error; }
  return 'accepted';
};
const read = (id: string) => call<RecordFacts>('GET', `/api/records/${id}/facts`);
const pass = async () => { await app.mind.run(true); };
const wait = () => Bun.sleep(3);
async function project(facts: object[] = [{ label: 'Venue', value: 'Town hall' }], fields: object = {}) {
  const [record] = app.store.createRecords('default-tasks', [{ title: 'Harbour opening', status: 'todo', ...fields }]);
  for (const fact of facts) await call('POST', `/api/records/${record!.id}/facts`, fact);
  await wait();
  return record!.id;
}
const note = (body: string, title = 'Call with Lena') => app.store.createRecords('default-notes', [{ title, body }])[0]!.id;
const MOVED = 'The Harbour opening moves to the old mill from 2027-02.';
const answer = async (id: string, given: string) => {
  const { suggestions: [item], facts } = await read(id);
  return call<RecordFacts>('POST', `/api/facts/${item!.id}/answer`, { answer: given, seen: item!.updatedAt, fact: facts.find((fact) => fact.id === item!.factId)!.updatedAt });
};

test('nothing is sent to a model that was given up while the request was waiting', async () => {
  await project();
  note(MOVED);
  await pass();
  const { still } = asked[0]!;
  expect(still).not.toThrow();
  app.store.setSetting('default.ask.model', 'another-model');
  expect(still).toThrow('suggest_model_changed');
  app.store.setSetting('default.ask.provider', null);
  expect(still).toThrow('suggest_no_model');
});

test('the model for questions compares facts, also when connections have a model of their own', async () => {
  app.store.setSetting('default.connect.provider', 'ollama');
  app.store.setSetting('default.connect.model', 'small');
  await project();
  note(MOVED);
  await pass();
  expect(asked.map(({ provider }) => provider)).toEqual(['google']);
  app.store.setSetting('default.connect.model', 'other');
  expect(asked[0]!.still).not.toThrow();
});

test('a record deleted for good while the request waits is not sent, and what is left is read later', async () => {
  await project();
  const gone = note(MOVED);
  await pass();
  const { kept, prompt } = asked[0]!;
  expect(prompt).toContain(MOVED);
  expect(kept).not.toThrow();
  const { token } = await call<{ token: string }>('GET', `/api/records/${gone}/erase`);
  await call('POST', `/api/records/${gone}/erase`, { token, confirm: true });
  expect(kept).toThrow('record_erased');
});

test.each(['key_denied', 'suggest_model_changed', 'record_erased', 'reply_stopped'])('%s: no model read the texts, so none is passed over', async (code) => {
  await project();
  for (let n = 1; n <= 8; n += 1) { note(MOVED, `Call ${n}`); await wait(); }
  reply = () => { throw new LumenError(code, 409); };
  app.store.setSetting('mind.aiDaily', '100');
  for (let n = 0; n < 5; n += 1) await pass();
  expect(asked.length).toBe(5);
  reply = () => [];
  asked = [];
  await pass();
  expect(textsOf(asked[0]!.prompt).map(({ title }) => title)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `Call ${n}`));
});

test('a new note suggests a value with its sentence, and nothing changes before a yes', async () => {
  const id = await project();
  const source = note(`We talked.\n${MOVED} Bring chairs.`);
  reply = () => [{ says: 'changed', value: 'old mill', date: '2027-02', quote: MOVED }];
  await pass();
  const before = await read(id);
  expect(before.facts.map((fact) => [fact.value, fact.state])).toEqual([['Town hall', 'current']]);
  expect(before.suggestions).toMatchObject([{ says: 'changed', value: 'old mill', date: '2027-02', model: 'model-test', source: { kind: 'record', ref: source, title: 'Call with Lena', quote: MOVED } }]);
  expect((await call<NextStep[]>('GET', '/api/mind/steps')).find((step) => step.kind === 'facts')).toMatchObject({ title: 'Harbour opening', count: 1, record: { id } });
  expect((await call<{ events: MindEvent[] }>('GET', '/api/mind/timeline')).events.find((event) => event.kind === 'compared')).toMatchObject({ count: 1, detail: 'model-test' });

  const after = await answer(id, 'accept');
  expect(after.suggestions).toEqual([]);
  expect(after.facts).toMatchObject([
    { value: 'old mill', state: 'current', trueFrom: '2027-02', actor: 'user', sources: [{ kind: 'record', ref: source, quote: MOVED }] },
    { value: 'Town hall', state: 'past', trueUntil: '2027-02' }]);
  expect(asked.length).toBe(1);
});

test('"still true" and "no longer true" wait as well, at every level of autonomy', async () => {
  await call('PUT', '/api/mind/settings', { autonomy: 'all' });
  const id = await project([{ field: 'priority' }], { priority: 'high' });
  note('Harbour opening: the priority is still high.');
  reply = () => [{ says: 'same', quote: 'the priority is still high' }];
  await pass();
  expect(await read(id)).toMatchObject({ facts: [{ checkedAt: null }], suggestions: [{ says: 'same', value: 'high' }] });
  expect((await answer(id, 'accept')).facts).toMatchObject([{ value: 'high', sources: [{ kind: 'person' }, { kind: 'record', stance: 'supports' }] }]);
  expect((await read(id)).facts[0]!.checkedAt).toBeGreaterThan(0);

  await wait();
  note('Harbour opening has no priority any more.', 'Second call');
  reply = () => [{ says: 'ended', quote: 'Harbour opening has no priority any more.' }];
  await pass();
  expect(app.store.getRecord(id).data.priority).toBe('high');
  expect((await answer(id, 'accept')).facts).toMatchObject([{ state: 'past', value: 'high' }]);
  expect(app.store.getRecord(id).data.priority ?? null).toBe(null);
});

test('a field only gets a value it can hold, and accepting changes the record', async () => {
  const id = await project([{ field: 'priority' }], { priority: 'high' });
  note('Harbour opening: Lena lowered it, low is enough now.');
  const quote = 'Lena lowered it, low is enough now.';
  reply = () => [{ says: 'changed', value: 'whenever', quote }, { says: 'changed', value: 'LOW', quote }];
  await pass();
  expect((await read(id)).suggestions.map((item) => item.value)).toEqual(['low']);
  await answer(id, 'accept');
  expect(app.store.getRecord(id).data.priority).toBe('low');
});

test('without the exact sentence, or with a value or date it does not hold, nothing is made up', async () => {
  const id = await project();
  note(MOVED);
  reply = () => [
    { says: 'changed', value: 'old mill', quote: 'The Harbour opening moves to the new mill.' },
    { says: 'changed', value: 'castle', quote: MOVED },
    { fact: 7, says: 'ended', quote: MOVED }, { text: 9, says: 'ended', quote: MOVED }, { says: 'ended', quote: 'mill' },
    { says: 'changed', value: 'the old mill', date: '2031-05', quote: MOVED },
  ];
  await pass();
  expect((await read(id)).suggestions).toMatchObject([{ value: 'the old mill', date: null }]);
});

test('a declined sentence does not come back, and a refusal can be taken back', async () => {
  const id = await project();
  note(MOVED);
  reply = () => [{ says: 'changed', value: 'old mill', quote: MOVED }];
  await pass();
  const item = (await read(id)).suggestions[0]!;
  expect((await answer(id, 'decline')).suggestions).toEqual([]);
  expect((await call<RecordFacts>('POST', `/api/facts/${item.id}/answer`, { answer: 'restore', seen: 0, fact: 0 })).suggestions).toHaveLength(1);
  await answer(id, 'decline');
  await wait();
  note(`Again: ${MOVED}`, 'Copy');
  await pass();
  expect(asked.length).toBe(2);
  expect((await read(id)).suggestions).toEqual([]);
});

test('both can stay until someone decides, and a stale window is refused', async () => {
  const id = await project();
  note(MOVED);
  reply = () => [{ says: 'changed', value: 'old mill', quote: MOVED }];
  await pass();
  const { suggestions: [item], facts: [fact] } = await read(id);
  expect(await refused(`/api/facts/${item!.id}/answer`, { answer: 'accept', seen: item!.updatedAt, fact: fact!.updatedAt - 1 })).toBe('fact_changed');
  expect(await refused(`/api/facts/${fact!.id}/answer`, { answer: 'accept', seen: fact!.updatedAt, fact: fact!.updatedAt })).toBe('fact_changed');
  const { facts } = await answer(id, 'both');
  expect(facts.map((entry) => [entry.value, entry.state, entry.disagrees.length])).toEqual([['old mill', 'current', 1], ['Town hall', 'current', 1]]);
});

test('texts about no fact, and texts older than the fact, reach no model', async () => {
  await pass();
  note('The Harbour opening is at the old mill.');
  await wait();
  await project();
  note('Something else entirely.');
  note('The Harbour openings are many.');
  await pass();
  expect(asked).toEqual([]);
  // Off means off, also when someone starts a pass.
  await call('PUT', '/api/mind/settings', { ai: false });
  note(MOVED);
  await pass();
  expect(asked).toEqual([]);
  await call('PUT', '/api/mind/settings', { ai: true, aiDaily: 1 });
  app.mind.timeline.add({ kind: 'understood' });
  await pass();
  expect(asked).toEqual([]);
});

const chat = (thread: string, mode: string, text = MOVED) => {
  const now = Date.now();
  app.db.query("INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, 'Plans', '{\"kind\":\"all\"}', ?, ?)").run(thread, now, now);
  app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at, learning_mode) VALUES (?, ?, 1, ?, 'ANSWERED', '[]', 'ollama', 'm', ?, ?)")
    .run(crypto.randomUUID(), thread, text, now, mode);
};
const allow = async (aiChats: boolean) => { await call('PUT', '/api/mind/settings', { aiChats }); await wait(); };

test('background AI and learning from chats together do not send a chat message anywhere', async () => {
  await project();
  app.store.setSetting('learning.mode', 'review');
  chat('one', 'review');
  await pass();
  expect(asked).toEqual([]);
  expect(await call<{ settings: object }>('GET', '/api/mind/status')).toMatchObject({ settings: { ai: true, aiChats: false } });
});

test('with a yes of their own, only later messages are read, with learning on, and never the answers', async () => {
  const id = await project();
  chat('before', 'review');
  await wait();
  await allow(true);
  await pass();
  expect(asked).toEqual([]);
  chat('one', 'review');
  await pass();
  expect(asked).toEqual([]);
  app.store.setSetting('learning.mode', 'review');
  chat('two', 'off');
  app.db.query("UPDATE chat_threads SET title = 'QUILLFEATHER pays' WHERE id = 'one'").run();
  reply = () => [{ says: 'changed', value: 'old mill', quote: MOVED }];
  await pass();
  expect(textsOf(asked[0]!.prompt)).toHaveLength(1);
  expect(asked[0]!.prompt).not.toContain('ANSWERED');
  // Its name can be a model's, made from an answer or from records that must stay out.
  expect(asked[0]!.prompt).not.toContain('QUILLFEATHER');
  expect((await read(id)).suggestions[0]!.source).toMatchObject({ kind: 'chat', title: 'QUILLFEATHER pays' });
  // The suggestion came from the chat, so it goes with it.
  await call('DELETE', '/api/chat/one');
  expect((await read(id)).suggestions).toEqual([]);
  expect(app.db.query("SELECT count(*) AS n FROM fact_sources WHERE quote LIKE '%old mill%'").get()).toEqual({ n: 0 });
  await allow(false);
  chat('three', 'review');
  await pass();
  expect(asked).toHaveLength(1);
});

test('messages written while background AI was off are not read once it is on again', async () => {
  await project();
  app.store.setSetting('learning.mode', 'review');
  await allow(true);
  await call('PUT', '/api/mind/settings', { ai: false });
  chat('meanwhile', 'review');
  await wait();
  await call('PUT', '/api/mind/settings', { ai: true });
  await wait();
  chat('after', 'review', `${MOVED} Again.`);
  await pass();
  expect(asked.flatMap((request) => textsOf(request.prompt).map((item) => item.text))).toEqual([`${MOVED} Again.`]);
});

test('suggestions about a fact that was replaced since do not use up the places of its record', async () => {
  const id = await project();
  const fact = (await read(id)).facts[0]!;
  const row = app.db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, replaces, actor, updated_at) VALUES (?, ?, 'Venue', ?, 1, 'suggested', ?, 'model', 1)");
  for (let n = 0; n < 20; n += 1) row.run(`old${n}`, id, `Place ${n}`, fact.id);
  await call('POST', `/api/facts/${fact.id}`, { action: 'update', seen: fact.updatedAt, value: 'Library' });
  expect((await read(id)).suggestions).toEqual([]);
  await wait();
  note(MOVED);
  reply = () => [{ says: 'changed', value: 'old mill', quote: MOVED }];
  await pass();
  expect((await read(id)).suggestions).toMatchObject([{ says: 'changed', value: 'old mill' }]);
});

test('"both" stops at 500 current facts, and a suggestion is answered, not changed', async () => {
  const id = await project();
  note(MOVED);
  reply = () => [{ says: 'ended', quote: MOVED }];
  await pass();
  const [ended] = (await read(id)).suggestions;
  for (const action of ['reopen', 'dates', 'remove']) expect(await refused(`/api/facts/${ended!.id}`, { action, seen: ended!.updatedAt })).toBe('fact_changed');
  await answer(id, 'decline');
  await wait();
  const other = `${MOVED} Really.`;
  note(other);
  reply = () => [{ says: 'changed', value: 'old mill', quote: other }];
  await pass();
  const row = app.db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES (?, ?, 'x', 'y', 1, 'current', 'user', 1)");
  app.db.transaction(() => { for (let n = 0; n < 499; n += 1) row.run(`f${n}`, id); })();
  expect(await answer(id, 'both').then(() => 'accepted', (error: LumenError) => error.code)).toBe('limit_reached');
  expect((await read(id)).suggestions).toHaveLength(1);
});

test('an accepted fact stays without the words of its chat when that chat goes, whichever way it goes', async () => {
  app.store.setSetting('learning.mode', 'review');
  await allow(true);
  const [named] = app.store.createRecords('default-notes', [{ title: 'Quayside minutes', body: 'x' }]);
  const ways: Record<string, () => Promise<unknown>> = {
    deleted: () => call('DELETE', '/api/chat/deleted'),
    erased: async () => {
      const { token } = await call<{ token: string }>('GET', `/api/records/${named!.id}/erase`);
      await call('POST', `/api/records/${named!.id}/erase`, { token, confirm: true, chats: ['erased'] });
    },
    cleared: async () => {
      app.store.setSetting('repeats.answers', JSON.stringify(['cleared:the old mill']));
      app.db.query("UPDATE chat_threads SET updated_at = 1 WHERE id = 'cleared'").run();
      const { token, remove } = await call<{ token: string; remove: number }>('POST', '/api/retention/preview', { category: 'chat', keep: 30 });
      expect(remove).toBe(1);
      expect(await call<{ removed: number }>('POST', `/api/retention/${token}/confirm`, { confirm: true })).toMatchObject({ removed: 1 });
      expect(app.store.getSetting('repeats.answers')).toBeNull();
    },
  };
  for (const [thread, go] of Object.entries(ways)) {
    const id = await project();
    const said = `${MOVED.slice(0, -1)}, says ${thread}, see Quayside minutes.`;
    reply = (texts) => texts.flatMap(({ n, facts, text }) => text.includes(said) ? facts.map((fact) => ({ text: n, fact, says: 'changed', value: 'old mill', quote: said })) : []);
    chat(thread, 'review', said);
    await pass();
    await answer(id, 'accept');
    expect((await read(id)).facts[0]!.sources).toMatchObject([{ kind: 'chat', quote: said }]);
    await go();
    expect((await read(id)).facts[0]).toMatchObject({ value: 'old mill', state: 'current', sources: [{ kind: 'chat', ref: null, quote: null }] });
    expect(app.db.query('SELECT count(*) AS n FROM fact_sources WHERE instr(quote, ?)').get(thread)).toEqual({ n: 0 });
    app.store.deleteRecord(id);
  }
});

test('deleting the text for good removes what it suggested, also while the model is reading', async () => {
  const id = await project();
  const erase = async (record: string) => {
    const { token } = await call<{ token: string }>('GET', `/api/records/${record}/erase`);
    await call('POST', `/api/records/${record}/erase`, { token, confirm: true });
  };
  const first = note(MOVED);
  reply = () => [{ says: 'changed', value: 'old mill', quote: MOVED }];
  await pass();
  await answer(id, 'decline');
  await erase(first);
  expect(app.db.query("SELECT count(*) AS n FROM facts WHERE value = 'old mill'").get()).toEqual({ n: 0 });
  await wait();
  const second = note(MOVED, 'Another');
  reply = async () => { await erase(second); return [{ says: 'changed', value: 'old mill', quote: MOVED }]; };
  await pass();
  expect(asked.length).toBe(2);
  expect((await read(id)).suggestions).toEqual([]);
});

test('a reply that cannot be read is tried again with fewer texts and then left', async () => {
  await project();
  for (let n = 0; n < 3; n += 1) note(`${MOVED} (${n})`, `Note ${n}`);
  reply = () => 'no idea';
  for (let n = 0; n < 5; n += 1) await pass();
  expect(asked.map((request) => textsOf(request.prompt).length)).toEqual([3, 3, 2, 1, 1]);
  // The first was given up. The others are read as soon as the model answers properly.
  expect(app.mind.facts.waiting()).toBe(2);
  reply = () => [];
  for (let n = 0; n < 2; n += 1) await pass();
  expect(app.mind.facts.waiting()).toBe(0);
});

test('where imported records come from is not compared, and does not push real facts out', async () => {
  const id = await project();
  const { id: set } = app.store.createCollection({ name: 'People', fields: [{ key: 'name', label: 'Name', type: 'text' }] });
  const people = Array.from({ length: 12 }, (_, n) => `Person${n} Invented`);
  await call('POST', `/api/collections/${set}/records/bulk`, { source: 'import', items: people.map((name) => ({ name })), origins: { label: 'Source', values: people.map(() => 'City archive') } });
  await wait();
  note(`Lunch with ${people[0]} on Friday.`, 'Lunch');
  await pass();
  expect(asked).toEqual([]);
  note(`${MOVED} With ${people.join(', ')}.`);
  reply = () => [{ says: 'changed', value: 'old mill', quote: MOVED }];
  await pass();
  expect(asked).toHaveLength(1);
  expect(asked[0]!.prompt).not.toContain('City archive');
  expect((await read(id)).suggestions).toMatchObject([{ value: 'old mill' }]);
});
