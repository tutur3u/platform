import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { ChatStore } from '../src/chat/store';
import { observedChat } from '../src/chat/types';
import type { ErasePlan, EraseResult } from '../src/data/erase-types';
import { GenerationService } from '../src/generate/service';
import { ModelCatalog } from '../src/model-catalog/service';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { memoryKeychain, temporaryHome } from './helpers';

const WORD = 'zebrafinch';
const open: (() => void)[] = [];
afterEach(() => { for (const close of open.splice(0)) close(); });

/** The app with a model that plans its research from the records, and returns a summary of its thinking or none. Each answer takes the next of `thoughts`. */
function start(summary = '', thoughts: string[] = []) {
  const home = temporaryHome();
  const app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  open.push(() => { app.close(); home.cleanup(); });
  const post = (method: string, body?: unknown) => ({ method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  const call = async <T>(method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`, post(method, body))) as T;
  const usage = new UsageStore(app.store.db, new ModelCatalog(home.home));
  const chats = new ChatStore(app.store, usage);
  const reply = async (input: { maxOutputTokens?: number; onSummary?: (text: string, tokens: number) => void; onThinking?: (text: string, kind: 'full') => void }) => {
    if (input.maxOutputTokens === 800) return `1. Check whether the ${WORD} was paid 40.`;
    if (summary) input.onSummary?.(summary, 3);
    const thought = thoughts.shift();
    if (thought) input.onThinking?.(thought, 'full');
    return 'It is open.';
  };
  const service = new GenerationService(app.store, [{ id: 'fixture', label: 'Fixture', defaultModel: 'small', ready: async () => true, generate: async () => [], prepareText: async () => reply } as never],
    {}, undefined, undefined, usage);
  const research = async (chat: string, thinking = 'research') => {
    const response = await dispatch(chatRoutes(chats, service), new Request(`http://localhost/api/chat/${chat}/send`, post('POST',
      { question: 'What is open?', provider: 'fixture', model: 'small', thinking, observed: observedChat(chats.detail(chat)) }))) as Response;
    expect(await response.text()).toContain('"type":"done"');
  };
  const stored = () => JSON.stringify(app.db.query('SELECT * FROM chat_turns').all());
  const erase = async (id: string) => {
    const plan = await call<ErasePlan>('GET', `/api/records/${id}/erase`);
    return { plan, result: await call<EraseResult>('POST', `/api/records/${id}/erase`, { token: plan.token, confirm: true }) };
  };
  return { app, call, chats, research, stored, erase };
}

for (const summary of ['', `The ${WORD} costs 40, so it is late.`]) {
  test(`the plan of a research answer ${summary ? 'with' : 'without'} a thinking summary goes, and the answer stays`, async () => {
    const { app, chats, research, stored, erase } = start(summary);
    const [record] = app.store.createRecords('default-notes', [{ title: 'Private plan', body: `The ${WORD} costs 40.` }]);
    const chat = chats.create({ scope: { kind: 'all' } }).id;
    await research(chat);
    expect(chats.turns(chat)[0]!.activity).toMatchObject({ outline: expect.stringContaining(WORD), ...(summary ? { summary } : {}) });
    const { plan } = await erase(record!.id);
    expect(plan).toMatchObject({ thoughts: 1, chats: [] });
    expect(stored()).not.toContain(WORD);
    const [turn] = chats.turns(chat);
    expect(turn).toMatchObject({ answer: 'It is open.', activity: { mode: 'research' } });
    expect(turn!.activity?.outline).toBeUndefined();
  });
}

test('thinking kept with an answer goes when nothing else quotes the record, and thinking from before the record stays', async () => {
  const { app, chats, research, stored, erase } = start('', ['Roses come first', `The ${WORD} costs 40, so it is late`]);
  const chat = chats.create({ scope: { kind: 'all' } }).id;
  await research(chat, 'summary');
  await Bun.sleep(5);
  const [record] = app.store.createRecords('default-notes', [{ title: 'Private plan', body: `The ${WORD} costs 40.` }]);
  await research(chat, 'summary');
  const before = chats.turns(chat);
  expect(before.map((turn) => turn.activity?.thinking?.text)).toEqual(['Roses come first', `The ${WORD} costs 40, so it is late`]);
  expect([before[1]!.activity?.summary, before[1]!.activity?.outline]).toEqual([undefined, undefined]);
  const { plan } = await erase(record!.id);
  expect(plan).toMatchObject({ thoughts: 1, chats: [] });
  expect(stored()).not.toContain(WORD);
  const turns = chats.turns(chat);
  expect(turns.map((turn) => turn.answer)).toEqual(['It is open.', 'It is open.']);
  expect(turns[0]!.activity).toEqual(before[0]!.activity);
  expect(turns[1]!.activity).not.toHaveProperty('thinking');
});

test('the first message above an answer goes with the record, as it can repeat its words', async () => {
  const { app, chats, research, stored, erase } = start();
  const [record] = app.store.createRecords('default-notes', [{ title: 'Private plan', body: `The ${WORD} costs 40.` }]);
  const chat = chats.create({ scope: { kind: 'all' } }).id;
  await research(chat, 'standard');
  app.db.query("UPDATE chat_turns SET activity = json_set(activity, '$.opening', ?)").run(`I will look at the ${WORD}.`);
  expect(chats.turns(chat)[0]!.activity?.opening).toContain(WORD);
  expect((await erase(record!.id)).plan.thoughts).toBe(1);
  expect(stored()).not.toContain(WORD);
  expect(chats.turns(chat)[0]).toMatchObject({ answer: 'It is open.' });
});

test('research plans from before the record stay', async () => {
  const { app, chats, research, erase } = start();
  app.store.createRecords('default-notes', [{ title: 'Garden', body: 'Roses' }]);
  const chat = chats.create({ scope: { kind: 'all' } }).id;
  await research(chat);
  await Bun.sleep(5);
  const [record] = app.store.createRecords('default-notes', [{ title: 'Later' }]);
  expect((await erase(record!.id)).plan.thoughts).toBe(0);
  expect(chats.turns(chat)[0]!.activity?.outline).toContain('Check whether');
});

test('damaged settings about the person do not stop an erase, and go', async () => {
  for (const damaged of ['{oops', '{"names":7}', 'null', '[1]']) {
    const { app, erase } = start();
    const [record] = app.store.createRecords('default-notes', [{ title: 'Any note' }]);
    app.store.setSetting('mind.identity', damaged);
    app.store.setSetting('mind.identity.result', '{oops');
    expect((await erase(record!.id)).result).toMatchObject({ ok: true });
    expect(app.db.query('SELECT 1 FROM records WHERE id = ?').get(record!.id)).toBeNull();
    if (damaged !== 'null' && damaged !== '[1]') expect([app.store.getSetting('mind.identity'), app.store.getSetting('mind.identity.result')]).toEqual([null, null]);
  }
});

test('names typed for a contact that was taken back go with that contact, and other names stay', async () => {
  const { app, call, erase } = start();
  const [me, other] = app.store.createRecords('default-contacts', [{ name: 'Mai Tran', note: `Also known as:\n${WORD}` }, { name: 'Lan Vo' }]);
  await call('PUT', '/api/mind/identity', { record: me!.id });
  await call('PUT', '/api/mind/identity', { names: [WORD, 'Mai', 'Rosebud'] });
  // While a contact is chosen, erasing another one that has the name takes nothing away.
  app.store.updateRecord(other!.id, { name: 'Mai Vo' });
  await erase(other!.id);
  expect(app.store.getSetting('mind.identity')).toContain('Mai');
  await call('PUT', '/api/mind/identity', { record: null });
  await erase(me!.id);
  expect(JSON.parse(app.store.getSetting('mind.identity') ?? '{}')).toMatchObject({ record: null, names: ['Rosebud'] });
});

test('a name that only a fact of the contact held goes too, once no contact is chosen', async () => {
  const { app, call, erase } = start();
  const [me] = app.store.createRecords('default-contacts', [{ name: 'Mai Tran' }]);
  await call('POST', `/api/records/${me!.id}/facts`, { label: 'Nickname', value: WORD });
  app.store.setSetting('mind.identity', JSON.stringify({ record: null, names: [WORD, 'Rosebud'] }));
  await erase(me!.id);
  expect(JSON.parse(app.store.getSetting('mind.identity') ?? '{}')).toMatchObject({ record: null, names: ['Rosebud'] });
});
