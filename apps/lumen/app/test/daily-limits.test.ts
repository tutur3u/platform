import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import type { ReportUsage } from '../src/generate/ai-logging';
import type { MindSettings } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { knowModels } from './fixtures/answer-wire';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

type Input = { system: string; signal: AbortSignal; still?: () => void; onUsage?: ReportUsage };
const MODEL = 'gemini-2.5-pro';
const AWAY = { provider: 'google', model: MODEL, place: 'cloud' } as const;
let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let now: number;
let sent: number;
/** Right before a request would leave, and what comes back after it did. */
let before: () => void;
let reply: (input: Input) => Promise<string>;

/** The real service with a provider that never leaves this computer: only the last step, the request itself, is a stand-in. */
function open() {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  Object.assign(app.mind, { now: () => now });
  const { generators } = app.generation as unknown as { generators: Map<string, object> };
  for (const name of ['google', 'ollama']) generators.set(name, Object.create(generators.get(name)!, {
    waits: { value: () => false },
    prepareText: { value: async () => async (input: Input) => { before(); input.still?.(); sent += 1; return reply(input); } },
  }));
}
const silence = ({ signal }: Input) => new Promise<string>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
const written = async ({ system, onUsage }: Input) => {
  onUsage?.({ inputTokens: 1_000, outputTokens: 100, totalTokens: 1_100 });
  return system.includes('suggestions') ? '{"suggestions": []}' : '{"summary": "A harbour.", "points": [], "questions": [], "steps": []}';
};
const notes = (n = 6) => app.store.createRecords('default-notes', Array.from({ length: n }, () => ({ title: crypto.randomUUID(), body: 'The press runs at night.' })));
const allow = (values: Partial<MindSettings> = {}) => app.mind.configure({ ai: true, ...values });
const ai = () => app.mind.status().ai;
const until = async (done: () => boolean) => { for (let i = 0; i < 400 && !done(); i += 1) await Bun.sleep(5); expect(done()).toBe(true); };
/** A pass that ends in the middle of its request. */
async function cutOff(end: () => void) {
  const at = sent;
  const pass = app.mind.run();
  await until(() => sent > at);
  end();
  await pass;
}

/** The prices are read from the disk, and a cost that is counted before that stays unknown. */
const prices = () => dispatch(app.routes, new Request('http://localhost/api/models/catalog'));

beforeEach(async () => {
  data = temporaryHome();
  knowModels(data.home, [], [['google', MODEL]]);
  [now, sent, before, reply] = [Date.now(), 0, () => {}, written];
  open();
  await prices();
  app.store.setSetting('default.ask.provider', 'google');
  app.store.setSetting('default.ask.model', MODEL);
});
afterEach(() => { app.close(); data.cleanup(); });

test('a request that is cut off counts for both limits, so switching off and on again does not start the day over', async () => {
  notes();
  reply = silence;
  allow({ aiDaily: 1 });
  await cutOff(() => { app.mind.configure({ ai: false }); });
  expect(ai()).toMatchObject({ usedToday: 1, unpriced: 0 });
  const { spent } = ai();
  expect(spent).toBeGreaterThan(0);
  allow();
  expect(ai().state).toBe('waiting');
  await app.mind.run();
  await app.mind.run(true);
  expect(sent).toBe(1);
  // The cost alone ends the day as well.
  allow({ aiDaily: 50, aiDailyUsd: 0.01 });
  expect(spent).toBeGreaterThan(0.01);
  await app.mind.run(true);
  expect(sent).toBe(1);
  now += 86_400_000;
  expect(ai()).toMatchObject({ usedToday: 0, spent: 0 });
});

test('it counts as well when Lumen is closed before the reply', async () => {
  notes();
  reply = silence;
  allow({ aiDaily: 2 });
  for (let i = 0; i < 4; i += 1) {
    const at = sent;
    const pass = app.mind.run();
    await until(() => sent > at || app.mind.status().phase === 'idle');
    app.close();
    await pass;
    open();
  }
  expect(sent).toBe(2);
  expect(ai()).toMatchObject({ usedToday: 2, state: 'waiting' });
  expect(ai().spent).toBeGreaterThan(0);
});

test('while it runs nothing else may be sent for the money it can cost, but the page tells only what it did cost', async () => {
  notes();
  let during: object | undefined;
  reply = async (input) => { during ??= { ...ai(), full: app.mind.overCost(AWAY) }; return written(input); };
  allow({ aiDaily: 50, aiDailyUsd: 0.1 });
  await app.mind.run();
  expect(sent).toBeGreaterThan(0);
  expect(during).toMatchObject({ usedToday: 1, spent: 0, costReached: false, full: true });
  expect(ai()).toMatchObject({ usedToday: sent, unpriced: 0 });
  expect(ai().spent).toBeGreaterThan(0);
  expect(ai().spent).toBeLessThan(0.05);
  expect(app.mind.overCost(AWAY)).toBe(false);
  // Nothing stays behind for a day whose requests were all answered.
  expect(app.db.query("SELECT count(*) AS n FROM meta WHERE key LIKE 'setting.mind.failed.%'").get()).toEqual({ n: 0 });
});

test('what was not sent counts for nothing, and what a provider refused costs nothing', async () => {
  notes();
  allow({ aiDaily: 50 });
  before = () => { app.store.setSetting('default.ask.provider', 'off'); };
  await app.mind.run();
  expect(sent).toBe(0);
  expect(ai()).toMatchObject({ usedToday: 0, spent: 0, unpriced: 0 });
  before = () => {};
  app.store.setSetting('default.ask.provider', 'google');
  reply = async () => { throw new LumenError('provider_rate_limited', 429); };
  await app.mind.run(true);
  expect(sent).toBe(1);
  expect(ai()).toMatchObject({ usedToday: 1, spent: 0, unpriced: 0, lastError: 'provider_rate_limited' });
});

test('a request that left stays counted when it is stopped before a second try, whatever the reason is called', async () => {
  notes();
  allow({ aiDaily: 1, aiDailyUsd: 20 });
  for (const code of ['suggest_model_changed', 'record_erased', 'generation_busy', 'key_changed']) {
    app.mind.configure({ aiDaily: ai().usedToday + 1 });
    reply = async () => { throw new LumenError(code, 409); };
    const { usedToday, spent } = ai();
    const at = sent;
    await app.mind.run(true);
    expect([code, sent - at, ai().usedToday - usedToday]).toEqual([code, 1, 1]);
    expect(ai().spent).toBeGreaterThan(spent);
  }
});

test('advice that starts by itself counts as well when it is cut off, also by closing Lumen', async () => {
  const [one, two] = notes(2).map(({ id }) => id) as [string, string];
  reply = silence;
  allow({ aiDaily: 2 });
  const ask = (id: string) => dispatch(app.routes, new Request(`http://localhost/api/records/${id}/guidance/generate`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'google', model: MODEL, locale: 'en', auto: true }),
  }));
  void ask(one);
  await until(() => sent === 1);
  app.mind.configure({ ai: false });
  expect(ai().usedToday).toBe(1);
  allow();
  await Bun.sleep(20);
  void ask(two);
  await until(() => sent === 2);
  app.close();
  await Bun.sleep(20);
  open();
  expect(ai()).toMatchObject({ usedToday: 2, state: 'waiting' });
  expect(ai().spent).toBeGreaterThan(0.01);
});

test('one that waits for its turn after another reached the cost limit is not sent and counts for nothing', async () => {
  notes();
  allow({ aiDaily: 50, aiDailyUsd: 0.1 });
  before = () => { app.mind.counting(AWAY).counted.hold!(0.2)(0.2); };
  await app.mind.run();
  expect(sent).toBe(0);
  expect(ai()).toMatchObject({ usedToday: 1, spent: 0.2, unpriced: 0, costReached: true });
});

test('one on this computer that made room for a question of the person is taken back', () => {
  const [here, away] = (['device', 'cloud'] as const).map((place) => app.mind.counting({ ...AWAY, place }));
  here!.counted.hold!(0);
  away!.counted.hold!(0);
  expect(ai().usedToday).toBe(2);
  here!.unsent();
  away!.unsent();
  expect(ai().usedToday).toBe(1);
});

test('one a model on this computer reads is taken back when it is cut off, as nobody can charge for it', async () => {
  notes();
  app.store.setSetting('default.ask.provider', 'ollama');
  app.store.setSetting('default.ask.model', 'gemma4:e4b');
  reply = silence;
  allow({ aiDaily: 1 });
  await cutOff(() => { app.mind.configure({ ai: false }); });
  expect(ai()).toMatchObject({ usedToday: 0, spent: 0, unpriced: 0 });
});

test.each([
  ['found no connection', 'ConnectionRefused', false], ['lost its connection, so it may have arrived,', 'ECONNRESET', true],
])('one that %s', async (_, code, counted) => {
  app.close();
  let tried = 0;
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', fetch: async () => { tried += 1; throw Object.assign(new Error('No'), { code }); } });
  await prices();
  await app.secrets.set('google', canaryKey());
  // Nothing runs by itself before the key was used once.
  await app.secrets.get('google');
  notes();
  allow({ aiDaily: 1 });
  await app.mind.run();
  expect(tried).toBe(1);
  expect(ai()).toMatchObject({ usedToday: Number(counted), lastError: 'provider_error' });
  expect(ai().spent > 0).toBe(counted);
});

test('a request over midnight belongs to the day it was sent on, with its number and its cost', async () => {
  notes();
  const evening = new Date();
  evening.setHours(23, 59, 30, 0);
  now = evening.getTime();
  Object.assign(app.mind.timeline, { now: () => now });
  const day = [evening.getFullYear(), evening.getMonth() + 1, evening.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  before = () => { if (sent) throw new LumenError('generation_busy', 409); };
  reply = async (input) => { now += 60_000; return written(input); };
  allow({ aiDaily: 5 });
  await app.mind.run();
  expect(sent).toBe(1);
  expect(app.store.getSetting(`mind.failed.${day}`)).toBe('1');
  expect(ai()).toMatchObject({ usedToday: 0, spent: 0, unpriced: 0 });
});

test('without a known price a request that is cut off is counted and said', async () => {
  notes();
  app.store.setSetting('default.ask.model', 'gemini-invented');
  reply = silence;
  allow({ aiDaily: 1 });
  await cutOff(() => { app.mind.configure({ running: false }); });
  expect(ai()).toMatchObject({ usedToday: 1, spent: 0, unpriced: 1 });
});

test('a limit that is lowered while a request runs holds for the next one', async () => {
  notes();
  reply = async (input) => { app.mind.configure({ aiDaily: 1 }); return written(input); };
  allow({ aiDaily: 50 });
  await app.mind.run(true);
  await app.mind.run(true);
  expect(sent).toBe(1);
});

test('two kinds of background work at the same moment do not pass the limit together', async () => {
  notes();
  allow({ aiDaily: 1 });
  // This pass was allowed when it began, and asks again right before its request leaves.
  before = () => { app.mind.counting(AWAY).counted.hold!(0.02)(0.02); };
  await app.mind.run();
  expect(sent).toBe(0);
  expect(ai()).toMatchObject({ usedToday: 1, spent: 0.02 });
});

test('what a chat asks by itself goes by the limit of this project and by the one of all projects', () => {
  allow({ aiDailyUsd: null, everywhereUsd: 1 });
  const { daily } = app.mind;
  const settle = daily.hold(0.8);
  expect(ai()).toMatchObject({ everywhere: { usd: 0.8 } });
  expect([daily.allows(0.1), daily.allows(0.3)]).toEqual([true, false]);
  // Without room for all projects nothing is counted for this one either.
  expect(() => daily.hold(0.3)).toThrow('generation_busy');
  settle(0.2);
  expect(ai()).toMatchObject({ spent: 0.2, everywhere: { usd: 0.2 } });
  expect(daily.allows(0.3)).toBe(true);
  allow({ aiDailyUsd: 0.1 });
  expect(daily.allows(0.3)).toBe(false);
});
