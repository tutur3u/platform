import { afterEach, describe, expect, test } from 'bun:test';
import { ChatStore } from '../src/chat/store';
import { observedChat } from '../src/chat/types';
import type { RawChange } from '../src/chat-changes/reader';
import type { ThreadChanges } from '../src/chat-changes/types';
import type { ErasePlan } from '../src/data/erase-types';
import { MEASURED } from '../src/plan-card/types';
import { ModelCatalog } from '../src/model-catalog/service';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { say } from './chat-changes-setup';
import { closeAll, open, PROVIDERS, settled, wire, WIRE } from './fixtures/answer-wire';
import { temporaryHome } from './helpers';
import { numberIn, talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); closeAll(); });

type Call = <T>(method: string, path: string, body?: unknown) => Promise<T>;
const caller = (routes: Parameters<typeof dispatch>[0]): Call => async <T>(method: string, path: string, body?: unknown) => await dispatch(routes, new Request(`http://localhost${path}`,
  { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as T;

const NAME = 'Quillon Zebrafinch';
const PHONE = '0912 345 678';
const LOST = /Zebrafinch|0912|345 678/;

test('deleting for good reaches what a chat remembers and what was built around an answer, both at once', async () => {
  const at = talk(cleanup);
  const { store, db, mind, routes } = at.app;
  const call = caller(routes);
  store.setSetting('mind.recall', 'true');
  mind.profiles.save('me', { name: 'Robin', about: 'Keeps bees.' });
  const [gone, other] = store.createRecords('default-contacts', [{ name: NAME, phone: PHONE }, { name: 'Ode Marrow', phone: '0700 111 222' }], 'user').map(({ id }) => id) as [string, string];
  const cites = (input: Parameters<typeof numberIn>[0]) => `The phone of ${NAME} is ${PHONE} [${numberIn(input, NAME)}].`;

  // An answer with the record, one from an older chat, and one that has nothing to do with it.
  const first = at.open();
  const { turn: cited } = await at.ask(first, `What is the phone of ${NAME}?`, cites);
  const second = at.open();
  const { turn: recalled, last } = await at.ask(second, 'Which phone did we look up for the finch person, Quillon?', `It was ${PHONE}.`);
  expect(last).toContain('From older chats');
  // Every question of a small database gets all it has, so this one is about another dataset.
  store.createRecords('default-notes', [{ title: 'Bees', body: 'They sleep at night.' }], 'user');
  const third = at.open({ kind: 'collections', ids: ['default-notes'] });
  const { turn: apart } = await at.ask(third, 'Do bees sleep?', 'They do.');
  const stored = (id: string) => JSON.parse((db.query('SELECT activity FROM chat_turns WHERE id = ?').get(id) as { activity: string }).activity) as
    { unread?: unknown; shown?: unknown; steps: unknown[]; recalled?: { about?: string[]; records?: string[] } };
  expect(stored(recalled.id).recalled!.records).toContain(gone);
  expect(stored(recalled.id).recalled!.about!.length).toBeGreaterThan(0);

  // What was opened in those answers, a card for something new that names the person, an answered suggestion and a line of an import.
  at.chats.show(first, cited.id, { item: 'graph', open: false });
  at.chats.show(second, recalled.id, { item: 'table-1', open: true });
  at.chats.show(third, apart.id, { item: 'table-2', open: true });
  for (const title of [`Call ${NAME}`, 'Water the bees']) await call('POST', `/api/chat-changes/threads/${first}/turns/${cited.id}/act`, { ref: crypto.randomUUID(), change: { do: 'task', title } });
  await call('POST', `/api/records/${other}/guidance/dismiss`, { keys: [`similar:${gone}`, 'empty:body'] });
  db.query("INSERT INTO mind_events (ts, kind, record_id, other_id, detail) VALUES (1, 'linked', ?, ?, ?)").run(other, gone, `knows ${NAME}`);
  const cards = async () => (await call<ThreadChanges>('GET', `/api/chat-changes/threads/${first}`)).items;
  expect(await cards()).toHaveLength(2);

  await at.erase(gone);

  // The marks stand next to the choices, and neither took the other away.
  expect(stored(cited.id)).toMatchObject({ unread: true, shown: { graph: false } });
  expect(stored(recalled.id)).toMatchObject({ unread: true, shown: { 'table-1': true } });
  expect(stored(apart.id)).toMatchObject({ shown: { 'table-2': true } });
  expect(stored(apart.id).unread).toBeUndefined();
  for (const { id } of [cited, recalled]) expect(JSON.stringify([stored(id).recalled, (stored(id) as { given?: unknown }).given])).not.toContain(gone);
  expect(stored(recalled.id).recalled!.about!.length).toBeGreaterThan(0);
  expect((await cards()).map(({ ops: [op] }) => op)).toMatchObject([{ op: 'create', data: { title: 'Water the bees' } }]);
  expect(JSON.parse(store.getSetting(`guidance.${other}`)!)).toEqual({ answers: [{ key: 'empty:body' }] });
  expect(db.query("SELECT count(*) AS n FROM mind_events WHERE detail LIKE '%Zebrafinch%' OR record_id = ?1 OR other_id = ?1").get(gone)).toEqual({ n: 0 });

  // Opening something afterwards keeps the mark, and no model gets the value: here, in the chat that used it, or in a new one.
  at.chats.show(first, cited.id, { item: 'graph', open: true });
  expect(stored(cited.id)).toMatchObject({ unread: true, shown: { graph: true } });
  for (const provider of ['cloud', 'local']) for (const chat of [first, second, at.open()]) {
    expect(JSON.stringify((await at.ask(chat, 'And the phone we looked up for that person?', 'I find none.', { provider })).input)).not.toMatch(LOST);
  }
});

test('choices kept with an answer from before Lumen noted how it was written do not hide that it must stay out', async () => {
  const at = talk(cleanup);
  const [gone] = at.app.store.createRecords('default-contacts', [{ name: NAME, phone: PHONE }], 'user').map(({ id }) => id) as [string];
  const chat = at.open();
  const [turn] = at.chats.append(chat, { question: 'Whose phone was that?', answer: `${NAME}, ${PHONE}.`, sources: [], provider: 'cloud', model: 'm' }).turns;
  at.chats.show(chat, turn!.id, { item: 'graph', open: false });
  await at.erase(gone);
  expect(at.chats.turns(chat)[0]).toMatchObject({ activity: { unread: true }, shown: { graph: false } });
  expect(JSON.stringify((await at.ask(chat, 'And whose was it?')).input)).not.toMatch(LOST);
});

test('what Lumen keeps about an answer is no text of the chat, so a record that is called like it names no chat', async () => {
  const at = talk(cleanup);
  const call = caller(at.app.routes);
  const names = ['Given', 'Language', 'Recalled', 'Shown', 'Table-7'];
  at.app.store.setSetting('mind.recall', 'true');
  at.app.mind.profiles.save('me', { name: 'Robin', about: 'Keeps bees.' });
  const ids = at.app.store.createRecords('default-contacts', names.map((name) => ({ name })), 'user').map(({ id }) => id);
  const chat = at.open();
  const { turn } = await at.ask(chat, 'Do bees sleep?', 'They do.');
  at.chats.show(chat, turn.id, { item: 'table-7', open: true });
  expect((at.app.db.query('SELECT activity FROM chat_turns WHERE id = ?').get(turn.id) as { activity: string }).activity).toMatch(/"given".*"language".*"recalled"|"recalled".*"given".*"language"/);
  for (const id of ids) expect((await call<ErasePlan>('GET', `/api/records/${id}/erase`)).chats).toEqual([]);
});

/** Two questions with an older chat that knows a number. The model that reads the message for changes proposes that number each time. */
async function withOlder(provider: string, typed: string, changes: RawChange[]) {
  const reads = (body: unknown) => JSON.stringify(body).includes('Datasets and their fields:');
  const { app, calls, detail } = await open(provider, (init) => {
    if (reads(JSON.parse(String(init.body)))) return Response.json(WIRE[provider]!.whole(JSON.stringify({ message: 'fact', agrees: true, changes })));
    const pretend = wire(provider);
    pretend.start();
    pretend.say('As you said in the older chat, her phone is 0903 555 111.');
    pretend.end();
    return pretend.response();
  });
  const call = caller(app.routes);
  const { home, cleanup: remove } = temporaryHome();
  cleanup.push(remove);
  const chats = new ChatStore(app.store, new UsageStore(app.db, new ModelCatalog(home)));
  app.store.createRecords('default-contacts', [{ name: 'Mai' }]);
  app.store.setSetting('mind.recall', 'true');
  chats.append(chats.create({}).id, { question: 'Mai has the phone number 0903 555 111 now.', answer: 'Noted: the phone number of Mai is 0903 555 111.', sources: [], provider, model: 'm' });
  const { id } = (await detail()).thread;
  const response = await call<Response>('POST', `/api/chat/${id}/send`, { question: typed, typed: true, provider, model: WIRE[provider]!.model, observed: observedChat(await detail()) });
  expect(await response.text()).toContain('"type":"done"');
  let changed = await call<ThreadChanges>('GET', `/api/chat-changes/threads/${id}`);
  for (let turn = 0; turn < 200 && (calls.length < 2 || changed.reading.length); turn += 1) {
    await settled(() => calls.length > 1);
    changed = await call<ThreadChanges>('GET', `/api/chat-changes/threads/${id}`);
  }
  return { bodies: calls.map(({ body }) => body), turn: (await detail()).turns.at(-1)!, items: changed.items };
}

describe('a question that older chats went along with', () => {
  const older = say('field', 'Mai', 'Phone', '0903 555 111');

  test.each(PROVIDERS)('still asks the provider to keep nothing, and its card comes only from the words typed now (%s)', async (provider) => {
    const said = await withOlder(provider, 'Mai has the phone number 0903 123 456 now.', [older, say('field', 'Mai', 'Phone', '0903 123 456')]);
    const [question, reading, ...plans] = said.bodies;
    // Only the measured makers are asked for changes to datasets too.
    expect(plans).toHaveLength(MEASURED.includes(provider) ? 1 : 0);
    expect(said.turn.olderChats).toHaveLength(1);
    expect(JSON.stringify(question)).toContain('0903 555 111');
    // The changes to entries and those to datasets are both read from the words typed now, never from the older chat.
    for (const body of plans) expect(JSON.stringify(body)).toContain('Their datasets and fields:');
    for (const body of [reading, ...plans]) expect(JSON.stringify(body)).not.toContain('555 111');
    for (const body of [question!, reading!, ...plans]) {
      if (['openai', 'google'].includes(provider)) expect(body.store).toBe(false);
      else expect(body).not.toHaveProperty('store');
      expect(body).not.toHaveProperty('previous_response_id');
      expect(body).not.toHaveProperty('conversation');
    }
    expect(said.items.map(({ status, ops }) => [status, ops])).toMatchObject([['open', [{ op: 'set', fields: [{ key: 'phone', after: '0903 123 456' }] }]]]);
    expect(JSON.stringify(said.items)).not.toContain('555 111');
  });

  test('makes no card when the message only points at the older chat', async () => {
    const said = await withOlder('openai', 'Mai has the phone number we talked about.', [older]);
    expect(said.turn.olderChats).toHaveLength(1);
    expect(said.bodies).toHaveLength(3);
    expect(JSON.stringify(said.bodies[0])).toContain('0903 555 111');
    expect(JSON.stringify(said.bodies.slice(1))).not.toContain('555 111');
    expect(said.items).toEqual([]);
  });
});
