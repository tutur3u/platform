// What looking for changes in a message costs: how many requests, and what the cost limit of the day does to them.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { type ChatDetail, observedChat } from '../src/chat/types';
import { dailyCost } from '../src/chat-changes/daily-cost';
import { CHANGES_SETTING, type ThreadChanges } from '../src/chat-changes/types';
import type { TextInput } from '../src/generate/types';
import { Spending } from '../src/mind/spending';
import { dispatch } from '../src/server/router';
import { say } from './chat-changes-setup';
import { knowModels } from './fixtures/answer-wire';
import { memoryKeychain, temporaryHome } from './helpers';
import { planChat, planReply } from './plan-card-setup';

let at: ReturnType<typeof planChat>;
let spending: Spending;
/** What a request with one token each way comes to at the ordinary prices. Null for a model without a known price. */
let price: number | null;
function open(local = false) {
  at = planChat(local);
  spending = new Spending(at.store, () => '2026-12-24');
  price = 0.001;
  at.service.daily = dailyCost(at.store, { describe: () => ({ label: 'Stand-in', defaultModel: 'small', local }) } as never, { ordinary: () => price } as never, spending);
  at.contact('Mai Tran', { city: 'Vinh' });
}
beforeEach(() => open());
afterEach(() => at.close());

const NO = '{"change":false,"offer":false,"setup":false}';
const YES = '{"change":true,"offer":false,"setup":true}';
const QUESTION = { message: 'question' };
const FACT = { message: 'fact', changes: [say('field', 'Mai Tran', 'Phone', '0903 123 456')] };
const STATES = 'Mai Tran has the phone 0903 123 456.';
const ASKS = 'Add a task to call Mai Tran and give all my contacts a field for their shoe size.';
/** Sends one message in a chat that has an answer already, and says how many requests came of it. */
async function requests(message: string, replies: (string | object | (() => string))[], setups: object[] = [], before = 'Fine.') {
  const chat = at.chat();
  at.append(chat, 'Good morning', before);
  const count = () => at.requests.length + at.setups.requests.length;
  const already = count();
  at.setups.replies.push(...setups);
  const { turn } = await at.talk(chat, message, replies);
  at.setups.replies.length = 0;
  return { sent: count() - already, note: at.service.thread(chat).notes[turn.id] };
}
const SETUP = { asks: true, rest: true, steps: [] };

test('a plain question costs one request, one about one entry of a dataset two, a statement two and a change that is asked for four at most', async () => {
  expect((await requests('What is due this week?', [NO])).sent).toBe(1);
  expect((await requests('Which tasks are due this week?', [NO])).sent).toBe(1);
  // "Can you add a task" is a question in form only, so one that says "task" is read for a single change as well.
  expect((await requests('Is there a task due this week?', [QUESTION, NO])).sent).toBe(2);
  expect((await requests('Tuần này có công việc nào đến hạn không?', [QUESTION, NO])).sent).toBe(2);
  expect((await requests('Tuần này có gì đến hạn không?', [NO])).sent).toBe(1);
  expect((await requests(STATES, [FACT, planReply([], false)])).sent).toBe(2);
  expect((await requests(ASKS, [{ message: 'request' }, YES, planReply([])], [SETUP])).sent).toBe(4);
  // Each of them counts for the day with what it cost.
  expect(spending.spent()).toEqual({ usd: 0.026, unpriced: 0 });
});

test('a model that gets no plans is asked once at most, and one on this computer goes by no limit', async () => {
  const one = async (message: string, reply: object, provider: string) => { const { asked } = await at.talk(at.chat(), message, [reply], { provider }); return asked.length; };
  expect([await one('What is due this week?', QUESTION, 'other'), await one(STATES, FACT, 'other')]).toEqual([0, 1]);
  expect(spending.spent().usd).toBe(0.002);
  spending.add(5);
  expect(await one(STATES, FACT, 'other')).toBe(0);
  at.close();
  open(true);
  spending.add(5);
  expect([await one('What is due this week?', QUESTION, 'openai'), await one(STATES, FACT, 'openai')]).toEqual([0, 1]);
  expect(spending.spent().usd).toBe(5);
});

test('with the setting off none of them is sent', async () => {
  at.store.setSetting(CHANGES_SETTING, 'false');
  for (const message of ['What is due this week?', 'Which tasks are due this week?', STATES, ASKS]) expect([message, await requests(message, [FACT, YES, planReply([])], [SETUP])]).toEqual([message, { sent: 0, note: undefined }]);
});

test('when the limit of the day is reached none is sent, and only a message about a change gets a line', async () => {
  // Nobody chose a limit, so it is the usual one.
  spending.add(1);
  for (const [message, note] of [
    ['What is due this week?', undefined], ['Which tasks are due this week?', undefined], ['Tuần này có công việc nào đến hạn không?', undefined], ['Which tasks do I need to finish this week?', undefined],
    ['Thank you!', undefined], ['Translate this: Mai Tran is on holiday.', undefined], ['Can you tell me about Mai Tran?', undefined],
    [STATES, 'limit'], [ASKS, 'limit'], ['Can you add a task to call Linh?', 'limit'], ['Bạn đổi số của Mai Tran thành 0903 123 456 được không?', 'limit'], ['Thêm công việc gọi cho Linh', 'limit'],
  ] as const) expect([message, await requests(message, [FACT, YES, planReply([])], [SETUP])]).toEqual([message, { sent: 0, note }]);
  // A short yes is about a change only when the answer before offered one.
  expect((await requests('Yes please', [], [], 'Shall I add that to your tasks?')).note).toBe('limit');
  expect((await requests('Yes please', [], [], 'Mai lives in Vinh.')).note).toBeUndefined();
  // Without a limit they go on.
  spending.setLimit(null);
  expect((await requests('What is due this week?', [NO])).sent).toBe(1);
});

test('while there is a limit a model without a known price is not asked', async () => {
  price = null;
  expect(await requests('What is due this week?', [NO])).toEqual({ sent: 0, note: undefined });
  expect(await requests(STATES, [FACT])).toEqual({ sent: 0, note: 'limit' });
  // The same when only the request itself turns out to have no price.
  [price, at.costs.most] = [0.001, null];
  expect(await requests(STATES, [FACT])).toEqual({ sent: 0, note: 'limit' });
  spending.setLimit(null);
  price = null;
  expect((await requests(STATES, [FACT, planReply([], false)])).sent).toBe(2);
});

test('a limit that is reached in between ends the rest, and the line goes by what is known then', async () => {
  const last = (reply: string | object) => () => { spending.add(5); return typeof reply === 'string' ? reply : JSON.stringify({ message: 'request', agrees: false, changes: [], ...reply }); };
  const fresh = () => { at.store.setSetting('mind.spent', null); };
  // It was read and asks something, so nothing is missing.
  expect(await requests('Is there a task due this week?', [last(QUESTION)])).toEqual({ sent: 1, note: undefined });
  fresh();
  expect(await requests(ASKS, [last({ message: 'request' })])).toEqual({ sent: 1, note: 'limit' });
  fresh();
  expect(await requests('Could they all get a field for that?', [last(YES)], [SETUP])).toEqual({ sent: 1, note: 'limit' });
  fresh();
  // The one change that was found has its card, and needs no line.
  expect(await requests(STATES, [last(FACT)])).toEqual({ sent: 1, note: undefined });
  expect(at.store.db.query("SELECT count(*) AS n FROM learning_items WHERE key LIKE 'change:n:%'").get()).toEqual({ n: 1 });
});

test('in the app the requests count for the day and end with its limit', async () => {
  const data = temporaryHome();
  const MODEL = 'gemini-2.5-pro';
  knowModels(data.home, [], [['google', MODEL]]);
  const app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    // The prices are read from the disk, and a cost that is counted before that stays unknown.
    await dispatch(app.routes, new Request('http://localhost/api/models/catalog'));
    let calls = 0;
    /** What happens right before a request would leave. */
    let before = () => {};
    (app.generation as unknown as { generators: Map<string, object> }).generators.set('google', { id: 'google', label: 'google', defaultModel: MODEL, local: false, ready: async () => true, generate: async () => [],
      prepareText: async () => async (input: TextInput) => { if (input.format) before(); input.still?.(); calls += 1; input.onUsage?.({ inputTokens: 1_000, outputTokens: 100, totalTokens: 1_100 }); return input.format ? NO : 'Good.'; } });
    app.store.setSetting('default.ask.provider', 'google');
    app.store.setSetting('default.ask.model', MODEL);
    const call = async <T>(method: string, path: string, body?: object) => await dispatch(app.routes, new Request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) })) as T;
    const { id } = await call<{ id: string }>('POST', '/api/chat', { provider: 'google', model: MODEL });
    const ask = async (question: string) => {
      const already = calls;
      const observed = observedChat(await call<ChatDetail>('GET', `/api/chat/${id}`));
      await (await call<Response>('POST', `/api/chat/${id}/send`, { question, typed: true, provider: 'google', model: MODEL, observed, run: crypto.randomUUID() })).text();
      let changes: ThreadChanges;
      do { await Bun.sleep(5); changes = await call<ThreadChanges>('GET', `/api/chat-changes/threads/${id}`); } while (changes.reading.length);
      return { calls: calls - already, notes: Object.values(changes.notes) };
    };
    const spent = () => app.mind.status().ai.spent;
    const nothing = spent();
    expect(await ask('What is due this week?')).toEqual({ calls: 2, notes: [] });
    // The answer itself is the person's own and does not count here.
    const { cost } = app.store.db.query("SELECT cost_nanos / 1e9 AS cost FROM ai_usage WHERE operation = 'process'").get() as { cost: number };
    expect(cost).toBeGreaterThan(0);
    expect(spent() - nothing).toBeCloseTo(cost, 9);
    // The last check, when something else used the limit up in between. Nothing left, so Usage has no line for it.
    const looked = () => (app.store.db.query("SELECT count(*) AS n FROM ai_usage WHERE operation = 'process'").get() as { n: number }).n;
    before = () => { app.mind.spent(null, 1); };
    expect(await ask('Bao Le has the phone 0903 123 456.')).toEqual({ calls: 1, notes: ['limit'] });
    expect(looked()).toBe(1);
    before = () => {};
    expect(await ask('What is due this week?')).toEqual({ calls: 1, notes: ['limit'] });
    expect(await ask('Mai Tran has the phone 0903 123 456.')).toEqual({ calls: 1, notes: ['limit', 'limit'] });
    expect(looked()).toBe(1);
    app.mind.configure({ aiDailyUsd: null });
    expect((await ask('What is due this week?')).calls).toBe(2);
  } finally { app.close(); data.cleanup(); }
});
