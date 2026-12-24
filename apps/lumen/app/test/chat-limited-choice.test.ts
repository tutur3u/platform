// Whether linked records go along in a limited chat: who decides it, where it is kept, and when it goes back to no.
import { afterEach, expect, test } from 'bun:test';
import { LINKED_BY_DEFAULT } from '../src/chat/scope-links';
import { ChatStore } from '../src/chat/store';
import { type ChatDetail, observedChat } from '../src/chat/types';
import { linkedOf } from '../src/chat/linked-choice';
import { GenerationService } from '../src/generate/service';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { cleanUp, limitedWorkshop, OUTSIDE } from './fixtures/limited-chat';

afterEach(cleanUp);
const KEY = 'chat.linked';
const ASKED = 'Who makes the Lantern workshop?';
const code = (work: () => unknown) => { try { work(); return 'done'; } catch (error) { return (error as { code: string }).code; } };

test('a new chat starts limited, also when it is asked to start otherwise', async () => {
  const { chats, ask, store, limited } = limitedWorkshop();
  expect(LINKED_BY_DEFAULT).toBe(false);
  const made = chats.create({ scope: limited, linked: true });
  expect(made.linked).toBe(false);
  expect((await ask(made.id, ASKED)).all).not.toMatch(OUTSIDE);
  expect(store.getSetting(KEY)).toBeNull();
  for (const scope of [{ kind: 'all' }, { kind: 'records', ids: [store.listRecords(limited.kind === 'collections' ? limited.ids[0]! : '').records[0]!.id] }]) {
    const { id, linked } = chats.create({ scope });
    expect(linked).toBeUndefined();
    // There is nothing to choose in these.
    expect(code(() => chats.update(id, { linked: true }))).toBe('invalid_request');
  }
});

test('a choice before the first question holds after it, and in the list of chats', async () => {
  const { chats, ask, open, include, limited, plans, store } = limitedWorkshop();
  const chat = open(limited);
  expect(include(chat).linked).toBe(true);
  expect((await ask(chat, ASKED)).all).toContain('Maple Oduya');
  // With the datasets it was given for, as it says nothing about any other.
  expect(JSON.parse(store.getSetting(KEY)!)).toEqual({ [chat]: [plans] });
  expect(chats.list('').map(({ linked }) => linked)).toEqual([true]);
  // Anything else about the chat can change without it.
  expect(chats.update(chat, { title: 'Lamps', pinned: true }).linked).toBe(true);
  expect(include(chat, false).linked).toBe(false);
  expect((await ask(chat, ASKED)).last).not.toMatch(OUTSIDE);
});

test('what is missing, damaged or unknown keeps linked records out', async () => {
  const { chats, ask, open, limited, plans, crew, store } = limitedWorkshop();
  const chat = open(limited);
  await ask(chat, 'What is planned?');
  for (const value of [null, '', '{oops', '[]', 'true', '"yes"', 'null', '{}', ...['true', '"true"', '1', 'null', '{}', '[]', '[true]', `"${plans}"`, `["${crew}"]`, `["${plans}","${crew}"]`].map((one) => `{"${chat}":${one}}`), `{"another":["${plans}"]}`]) {
    store.setSetting(KEY, value);
    expect([value, chats.get(chat).linked]).toEqual([value, false]);
    expect((await ask(chat, ASKED)).all).not.toMatch(OUTSIDE);
  }
  // Choosing works again after that.
  store.setSetting(KEY, '{oops');
  expect(chats.update(chat, { linked: true }).linked).toBe(true);
});

test('another dataset, or one less, takes the choice back', async () => {
  const { chats, ask, open, include, limited, plans, ledger, store } = limitedWorkshop();
  for (const asked of [false, true]) for (const next of [{ kind: 'collections', ids: [plans, ledger] }, { kind: 'all' }]) {
    const chat = open(limited);
    if (asked) await ask(chat, 'What is planned?');
    include(chat);
    // The same datasets again are no change.
    expect(chats.update(chat, { scope: limited }).linked).toBe(true);
    chats.update(chat, { scope: next });
    expect(chats.update(chat, { scope: limited }).linked).toBe(false);
    expect(chats.update(chat, { scope: { kind: 'collections', ids: [plans, ledger] } }).linked).toBe(false);
    include(chat);
    expect(chats.update(chat, { scope: limited }).linked).toBe(false);
    // Not both at once either: nobody has seen yet what that would mean.
    expect(code(() => chats.update(chat, { scope: next, linked: true }))).toBe('invalid_request');
    expect((await ask(chat, ASKED)).all).not.toMatch(OUTSIDE);
  }
  expect(store.getSetting(KEY)).toBeNull();
});

test('the choice goes with its chat: by hand, by age, and when an older Lumen deleted it', async () => {
  const own = limitedWorkshop();
  const { app, chats, ask, open, include, limited, store } = own;
  const make = async () => { const chat = open(limited); await ask(chat, 'What is planned?'); include(chat); return chat; };
  const [first, second, third, stays] = [await make(), await make(), await make(), await make()];
  const kept = () => Object.keys(JSON.parse(store.getSetting(KEY) ?? '{}'));
  expect(kept()).toHaveLength(4);
  chats.remove(first);
  expect(kept()).toEqual([second, third, stays]);
  store.db.query('UPDATE chat_threads SET updated_at = 1 WHERE id = ?').run(second);
  const call = (method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }));
  const { token } = await call('POST', '/api/retention/preview', { category: 'chat', keep: 30 }) as { token: string };
  await call('POST', `/api/retention/${token}/confirm`, { confirm: true });
  expect(kept()).toEqual([third, stays]);
  // An older Lumen knows nothing of the setting. The next start sweeps it.
  store.db.query('DELETE FROM chat_threads WHERE id = ?').run(third);
  new ChatStore(store, undefined as never);
  expect(kept()).toEqual([stays]);
  expect(chats.get(stays).linked).toBe(true);
  store.setSetting(KEY, '{oops');
  new ChatStore(store, undefined as never);
  expect(store.getSetting(KEY)).toBeNull();
});

test('a chat that starts from another one goes on with its choice, and each has its own from then on', async () => {
  const { chats, ask, open, include, limited } = limitedWorkshop();
  for (const linked of [true, false, undefined]) {
    const chat = open(limited);
    if (linked !== undefined) include(chat, linked);
    const { turn } = await ask(chat, ASKED, linked ? 'Maple Oduya.' : 'I do not know.');
    const copy = chats.copy(chat, { id: turn.id, createdAt: turn.createdAt });
    expect(copy.linked).toBe(linked === true);
    const { all } = await ask(copy.id, 'And then?');
    if (linked) expect(all).toContain('Maple Oduya'); else expect(all).not.toMatch(OUTSIDE);
    include(chat, !linked);
    expect(chats.get(copy.id).linked).toBe(linked === true);
  }
});

test('an older Lumen that changes the datasets of a chat leaves no yes behind for the new ones', async () => {
  const { chats, ask, open, include, limited, plans, shifts, store } = limitedWorkshop();
  const chat = open(limited);
  await ask(chat, 'What is planned?');
  include(chat);
  // It writes the scope and knows nothing of the setting.
  const older = (ids: string[]) => { store.db.query('UPDATE chat_threads SET scope = ? WHERE id = ?').run(JSON.stringify({ kind: 'collections', ids }), chat); new ChatStore(store, undefined as never); };
  older([shifts]);
  expect(chats.get(chat).linked).toBe(false);
  expect(linkedOf(store, chat)).toBe(false);
  expect(chats.list('').map(({ linked }) => linked)).toEqual([false]);
  expect((await ask(chat, 'What is the Gannet harpoon shift for?')).last).not.toContain('river evening');
  for (const ids of [[plans, shifts], []]) { older(ids); expect(linkedOf(store, chat)).toBe(false); }
  // The datasets the person did say yes to, in any order.
  chats.update(chat, { scope: { kind: 'collections', ids: [plans, shifts] } });
  include(chat);
  older([shifts, plans]);
  expect(linkedOf(store, chat)).toBe(true);
});

/** A model that waits, so that something can change while it answers. */
function slow(own: ReturnType<typeof limitedWorkshop>) {
  const sent: string[] = [];
  let go = () => {};
  const generation = new GenerationService(own.store, [{ id: 'cloud', label: 'cloud', defaultModel: 'm', ready: async () => true, generate: async () => [],
    prepareText: async () => async (input) => { sent.push(JSON.stringify(input.messages)); await new Promise<void>((resolve) => { go = resolve; }); return 'Yes.'; } }]);
  const routes = chatRoutes(own.chats, generation);
  const call = (method: string, path: string, body: unknown) => dispatch(routes, new Request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const send = (chat: string, detail: ChatDetail, seen = observedChat(detail)) => call('POST', `/api/chat/${chat}/send`, { question: ASKED, provider: 'cloud', model: 'm', observed: seen }) as Promise<Response>;
  const waits = async (n: number) => { for (let wait = 0; wait < 400 && sent.length < n; wait += 1) await Bun.sleep(5); expect(sent).toHaveLength(n); };
  return { sent, call, send, waits, go: () => go() };
}

test('the server goes by its own choice when a question is sent, and a change counts from the next one', async () => {
  const own = limitedWorkshop();
  const { chats, open, include, limited, store } = own;
  const { sent, call, send, waits, go } = slow(own);
  const chat = open(limited);
  const page = chats.detail(chat);
  // Whatever a page says, the server does not send more than the person chose.
  const first = await send(chat, page, { ...observedChat(page), linked: true });
  await waits(1);
  expect(sent[0]).not.toMatch(OUTSIDE);
  // Another window includes them while the answer is written. That answer is still saved.
  await expect((async () => call('PATCH', `/api/chat/${chat}`, { model: 'x', linked: true }))()).rejects.toMatchObject({ code: 'generation_busy' });
  await call('PATCH', `/api/chat/${chat}`, { linked: true });
  go();
  expect(await first.text()).toContain('"type":"done"');
  expect(chats.turns(chat)).toHaveLength(1);
  expect(linkedOf(store, chat)).toBe(true);
  // A window that still says they stay out sends nothing, so the person sees the change first.
  const old = { ...observedChat(chats.detail(chat)), linked: false };
  expect(code(() => chats.forSend(chat, old))).toBe('chat_stale');
  const { linked: _, ...older } = old;
  expect(code(() => chats.forSend(chat, older))).toBe('chat_stale');
  const second = await send(chat, chats.detail(chat));
  await waits(2);
  expect(sent[1]).toContain('Maple Oduya');
  // Left out again meanwhile: the running answer has all it asks for and is saved, and the next question does without.
  const seen = chats.detail(chat);
  include(chat, false);
  go();
  expect(await second.text()).toContain('"type":"done"');
  const third = await send(chat, chats.detail(chat), { ...observedChat(chats.detail(chat)), linked: seen.thread.linked });
  await waits(3);
  expect(sent[2]).not.toMatch(OUTSIDE);
  go();
  await third.text();
});

for (const [hold, thinking] of [['a model that is not ready yet', 'standard'], ['the plan of a research', 'research']] as const) test(`leaving linked records out counts for a request that still waits for ${hold}`, async () => {
  const own = limitedWorkshop();
  const { chats, open, include, limited, store } = own;
  const sent: string[] = [];
  const gates: (() => void)[] = [];
  const gate = () => new Promise<void>((resolve) => { gates.push(resolve); });
  const generation = new GenerationService(store, [{ id: 'cloud', label: 'cloud', defaultModel: 'm', ready: async () => true, generate: async () => [],
    prepareText: async () => {
      if (thinking === 'standard') await gate();
      return async (input) => { input.still?.(); sent.push(JSON.stringify(input.messages)); if (thinking === 'research' && sent.length === 1) await gate(); return 'Yes.'; };
    } }]);
  const chat = open(limited);
  const send = async (change?: boolean) => {
    sent.length = gates.length = 0;
    const response = await dispatch(chatRoutes(chats, generation), new Request(`http://localhost/api/chat/${chat}/send`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: ASKED, provider: 'cloud', model: 'm', thinking, observed: observedChat(chats.detail(chat)) }) })) as Response;
    for (let wait = 0; wait < 400 && !gates.length; wait += 1) await Bun.sleep(5);
    expect(gates).toHaveLength(1);
    const before = sent.length;
    if (change !== undefined) include(chat, change);
    gates[0]!();
    return { events: await response.text(), after: sent.slice(before) };
  };
  include(chat);
  const kept = await send();
  expect(kept.events).toContain('"type":"done"');
  expect(kept.after.join('')).toContain('Maple Oduya');
  const { events, after } = await send(false);
  expect(after).toEqual([]);
  expect(events).toContain('chat_stale');
  expect(chats.turns(chat)).toHaveLength(1);
  // The other way round, what began without them goes on without them.
  const without = await send(true);
  expect(without.events).toContain('"type":"done"');
  expect(without.after.join('')).toContain('river evening');
  expect(without.after.join('')).not.toMatch(OUTSIDE);
});

test('only numbers are kept about what was left out, and deleting one of those records for good needs nothing more', async () => {
  const own = limitedWorkshop();
  const { ask, open, limited, erase, maple, birch, grant, shift, organization, crew, store } = own;
  const chat = open(limited);
  await ask(chat, ASKED);
  const stored = () => (store.db.query('SELECT activity FROM chat_turns WHERE thread_id = ?').get(chat) as { activity: string }).activity;
  for (const id of [maple, birch, grant, shift, organization]) expect(stored()).not.toContain(id);
  expect(stored()).not.toMatch(/Maple|Birch|Quillfeather|Gannet|Fernlight|bankrolled/);
  await erase(maple);
  expect(JSON.parse(stored()).elsewhere[crew]).toBe(2);
  expect((await ask(chat, ASKED)).turn.activity?.elsewhere?.[crew]).toBe(1);
  // A whole dataset that is gone is not counted any more.
  store.deleteCollection(crew);
  expect(Object.keys((await ask(chat, ASKED)).turn.activity?.elsewhere ?? {})).not.toContain(crew);
});
