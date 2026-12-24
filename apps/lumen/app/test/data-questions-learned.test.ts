import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { ChatStore } from '../src/chat/store';
import { observedChat } from '../src/chat/types';
import { type Learned, liking, passedBy, shownOn } from '../src/questions/learned';
import type { DataQuestion } from '../src/questions/types';
import { dispatch } from '../src/server/router';
import { ModelCatalog } from '../src/model-catalog/service';
import { UsageStore } from '../src/usage/service';
import { answerTo, byTitle, club, isAsking, pass, readFolder } from './data-questions-world';
import { chunk, fakeStudio, MODEL, sse } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';

let homes: ReturnType<typeof temporaryHome>[];
let app: ReturnType<typeof openApp>;
let studio: ReturnType<typeof fakeStudio>;
const WORDED = 'Which of these lines about Mara Quill needs a second look?';
beforeEach(async () => {
  homes = [temporaryHome(), temporaryHome()];
  studio = fakeStudio({ loaded: 32_768, answer: (body) => sse(chunk({ role: 'assistant', content: JSON.stringify(answerTo(body, (prompt) => ({
    questions: prompt.split('\n').flatMap((line) => line.startsWith('{"n"') && line.includes('"kind":"rhythm"') ? [{ role: 'surprise', n: [(JSON.parse(line) as { n: number }).n], text: WORDED }] : []) }))) }), chunk({}, 'stop'), 'data: [DONE]\n\n') });
  app = openApp(homes[0]!.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: studio.fetcher });
  app.store.setSetting('default.ask.provider', 'lmstudio'); app.store.setSetting('default.ask.model', MODEL);
  app.mind.configure({ ai: false });
  await learn('review');
  await readFolder(app, homes[1]!.home, club());
  await pass(app);
});
afterEach(() => { app.close(); for (const { cleanup } of homes) cleanup(); });
const call = <T,>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as Promise<T>;
const learn = (mode: string) => call('PUT', '/api/learning/settings', { mode });
const shown = () => call<DataQuestion[]>('GET', '/api/mind/questions?locale=en');
const texts = async () => (await shown()).map(({ text }) => text).join('\n');
interface Stored { learned?: Learned; items: { text: string; keys: string[] }[] }
const kept = () => JSON.parse(app.store.getSetting('mind.questions')!) as Stored;
const teach = (learned: Learned) => app.store.setSetting('mind.questions', JSON.stringify({ ...kept(), learned }));
/** A new look, because something was added. */
const look = async () => { app.store.createRecords('default-notes', [{ title: 'Tea' }], 'user'); await pass(app); };

test('a kind counts as liked or not only when that is clear, and a day counts once', () => {
  const likes = liking({ asked: { gap: 3, change: 1, conflict: 2 }, away: { gap: 1, conflict: 1, twice: 2, empty: 1 } });
  expect((['gap', 'change', 'conflict', 'twice', 'empty', 'rhythm'] as const).map(likes)).toEqual([1, 0, 0, -1, 0, 0]);
  let passed: Learned['passed'] = {};
  for (const day of ['2026-12-01', '2026-12-02', '2026-12-04']) {
    expect(passedBy({ passed }, ['a'])).toBe(false);
    passed = shownOn({ passed }, ['a'], day)!;
    expect(shownOn({ passed }, ['a'], day)).toBeUndefined();
  }
  expect([passedBy({ passed }, ['a']), passedBy({ passed }, ['b'])]).toEqual([true, false]);
  const many = shownOn({ passed }, Array.from({ length: 150 }, (_, at) => `k${at}`), '2026-12-05')!;
  expect(Object.keys(many)).toHaveLength(100);
});

test('asking an offered question counts for its kind, once, and other questions count for nothing', async () => {
  const chats = new ChatStore(app.store, new UsageStore(app.db, new ModelCatalog(homes[0]!.home)));
  const { text } = (await shown()).find((one) => one.text.includes('Tuesday'))!;
  const { id } = chats.create({});
  const say = (question: string, replace?: string) => chats.append(id, { question, answer: 'x', sources: [], provider: 'p', model: 'm' }, replace ? { observed: observedChat(chats.detail(id)), replace } : undefined);
  say('What else is there?');
  expect(kept().learned?.asked).toBeUndefined();
  const turn = say(text).turns.at(-1)!;
  expect(kept().learned?.asked).toEqual({ rhythm: 1 });
  say(text, turn.id);
  expect(kept().learned?.asked).toEqual({ rhythm: 1 });
});

test('while learning is off nothing is counted, and turning it off empties what was', async () => {
  const chats = new ChatStore(app.store, new UsageStore(app.db, new ModelCatalog(homes[0]!.home)));
  /** Shows the questions, asks one and takes another away. */
  const use = async () => {
    const [, first, second] = await shown();
    chats.append(chats.create({}).id, { question: first!.text, answer: 'x', sources: [], provider: 'p', model: 'm' });
    await call('POST', '/api/mind/questions', { remove: second!.id });
    return second!;
  };
  const { id } = await use();
  const { asked, away, passed } = kept().learned!;
  for (const counts of [asked, away]) expect(Object.values(counts!)).toEqual([1]);
  expect(Object.keys(passed!).length).toBeGreaterThan(0);
  await call('POST', '/api/mind/questions', { restore: id });
  expect(Object.values(kept().learned!.away!)).toEqual([0]);
  await learn('off');
  expect(app.store.getSetting('mind.questions')).not.toContain('learned');
  await look();
  const gone = await use();
  await look();
  expect(app.store.getSetting('mind.questions')).not.toContain('learned');
  // It starts from nothing, and what was taken away meanwhile stays away.
  await learn('auto');
  expect(await texts()).not.toContain(gone.text);
  expect(kept().learned!.asked ?? kept().learned!.away).toBeUndefined();
});

test('kinds that were asked about go first, and kinds that were taken away go last', async () => {
  expect(await texts()).toContain('9400');
  expect(await texts()).not.toContain('RC-0110');
  teach({ asked: { gap: 2 } });
  await look();
  expect(await texts()).toContain('RC-0110');
  expect(await texts()).not.toContain('9400');
});

test('a question that was shown for days gives its place to another, and an erase forgets what was learned', async () => {
  const first = await shown();
  for (let at = 0; at < 3; at += 1) await shown();
  const { passed } = kept().learned!;
  expect(Object.values(passed!).map(([days]) => days)).toEqual(Object.values(passed!).map(() => 1));
  // Only the first few are seen everywhere.
  expect(Object.keys(passed!)).toHaveLength(3);
  const old = first[0]!;
  const { keys } = kept().items.find(({ text }) => text === old.text)!;
  teach({ passed: { [keys[0]!]: [3, '2026-01-01'] } });
  await look();
  const now = await shown();
  expect(now.findIndex(({ text }) => text === old.text)).toBeGreaterThan(0);
  expect(now.length).toBeGreaterThan(2);
  const id = byTitle(app).get('Repairs')!;
  const { token } = await call<{ token: string }>('GET', `/api/records/${id}/erase`);
  await call('POST', `/api/records/${id}/erase`, { token, confirm: true });
  expect(app.store.getSetting('mind.questions') ?? '').not.toContain('learned');
});

test('a question of a model that was passed by goes behind the others, and no request holds what was learned', async () => {
  await call('PUT', '/api/mind/settings', { ai: true, aiDaily: 100 });
  await call('PUT', '/api/mind/settings', { aiQuestions: true });
  teach({ asked: { outlier: 7_654_321 }, passed: { abcdefabcdef: [2, '2026-01-01'] } });
  for (let at = 0; at < 4; at += 1) await pass(app);
  expect(await texts()).toContain(WORDED);
  const [{ keys }] = [kept().items.find(({ text }) => text === WORDED)!];
  teach({ passed: { [keys[0]!]: [3, '2026-01-01'] } });
  const place = async () => (await shown()).findIndex(({ text }) => text === WORDED);
  const [before, at] = [(await shown()).length, await place()];
  expect(at).toBeLessThan(3);
  await look();
  expect((await shown()).length).toBe(before);
  expect(await place()).toBeGreaterThan(at);
  const asks = studio.state.chats.filter(isAsking);
  expect(asks.length).toBeGreaterThan(0);
  expect(JSON.stringify(studio.state.chats)).not.toMatch(/7654321|abcdefabcdef|"passed"|learned/);
});
