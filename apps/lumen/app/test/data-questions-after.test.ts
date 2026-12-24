import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ChatScope } from '../src/chat/types';
import { recordsBehind, wasOffered } from '../src/questions/behind';
import type { DataQuestion } from '../src/questions/types';
import { dispatch } from '../src/server/router';
import { byTitle, club, pass, readFolder } from './data-questions-world';
import { fakeStudio } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';

let homes: ReturnType<typeof temporaryHome>[];
let app: ReturnType<typeof openApp>;
let studio: ReturnType<typeof fakeStudio>;
let turns: number;
beforeEach(async () => {
  turns = 0;
  homes = [temporaryHome(), temporaryHome()];
  studio = fakeStudio({ loaded: 32_768 });
  app = openApp(homes[0]!.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: studio.fetcher });
  app.mind.configure({ ai: false });
  await readFolder(app, homes[1]!.home, club());
  await pass(app);
});
afterEach(() => { app.close(); for (const { cleanup } of homes) cleanup(); });
const call = <T,>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as Promise<T>;
/** An answer that rests on these files. */
const answered = (question: string, titles: string[], scope: ChatScope = { kind: 'all' }) => {
  const [id, ids] = [`turn${turns += 1}`, byTitle(app)];
  app.db.query("INSERT INTO chat_threads (id, title, pinned, scope, provider, model, created_at, updated_at) VALUES (?, 'x', 0, ?, NULL, NULL, 1, 1)").run(`chat${id}`, JSON.stringify(scope));
  app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, ?, 'x', ?, 'p', 'm', ?)")
    .run(id, `chat${id}`, question, JSON.stringify(titles.map((title) => ({ id: ids.get(title), title, collectionId: 'mind-library', linked: false }))), Date.now());
  return id;
};
const after = (turn: string, locale = 'en') => call<DataQuestion[]>('GET', `/api/mind/questions?locale=${locale}&turn=${turn}`);
const words = async (turn: string) => (await after(turn)).map(({ text }) => text);
const change = (body: object) => call('POST', '/api/mind/questions', body);

test('under an answer stands what else is found in its records, and nothing is sent for it', async () => {
  const bills = await after(answered('What did the club pay?', ['Bills']));
  expect(bills).toHaveLength(2);
  const id = byTitle(app).get('Bills')!;
  for (const { from, text } of bills) { expect(from).toContain(id); expect(text).not.toContain('Tuesday'); }
  expect(new Set(bills.map(({ text }) => text)).size).toBe(2);
  expect((await words(answered('Who came?', ['Weeks 5 to 8']))).join()).toContain('Tuesday');
  // Nothing stands out there, no record was read, or the answer is not there.
  for (const turn of [answered('Which cups?', ['Kitchen']), answered('Hello', []), 'none']) expect(await after(turn)).toEqual([]);
  expect(await after(answered('Ai?', ['Bills']), 'vi')).toEqual([]);
  expect(studio.state.chats).toHaveLength(0);
});

test('a chat about some datasets or records is offered nothing from outside', async () => {
  expect(await after(answered('One', ['Bills'], { kind: 'collections', ids: ['default-notes'] }))).toEqual([]);
  expect(await after(answered('Two', ['Bills'], { kind: 'records', ids: [byTitle(app).get('Bills')!] }))).toEqual([]);
  expect(await after(answered('Three', ['Bills'], { kind: 'collections', ids: ['mind-library'] }))).toHaveLength(2);
});

test('what was asked is not offered again in other words, and its records go along', async () => {
  const [one] = await after(answered('What did the club pay?', ['Bills']));
  expect(wasOffered(app.store, one!.text)).toBe(true);
  expect(recordsBehind(app.store, one!.text)).toContain(byTitle(app).get('Bills')!);
  const next = await after(answered(one!.text, ['Bills']));
  expect(next.map(({ text }) => text)).not.toContain(one!.text);
  // A new look at the records changes nothing about that.
  app.store.createRecords('default-notes', [{ title: 'Tea' }], 'user');
  await pass(app);
  expect(await words(answered('And now?', ['Bills']))).not.toContain(one!.text);
  expect(wasOffered(app.store, one!.text)).toBe(true);
});

test('one that was chosen and then taken away under an answer is still known as offered when it is sent', async () => {
  const turn = answered('What did the club pay?', ['Bills']);
  const main = (await call<DataQuestion[]>('GET', '/api/mind/questions?locale=en')).map(({ text }) => text);
  // One that stands under the answer only, and not in the list of a new chat.
  const under = (await after(turn)).find(({ text }) => !main.includes(text))!;
  const behind = recordsBehind(app.store, under.text);
  expect(behind).toContain(byTitle(app).get('Bills')!);
  await change({ remove: under.id });
  expect(await words(turn)).not.toContain(under.text);
  expect([wasOffered(app.store, under.text), recordsBehind(app.store, under.text)]).toEqual([true, behind]);
  await change({ restore: under.id });
  expect(await words(turn)).toContain(under.text);
});

test('one that is taken away under an answer stays away everywhere, Undo brings it back, and erasing takes all along', async () => {
  const turn = answered('What did the club pay?', ['Bills']);
  const before = await after(turn);
  for (const { id, text } of before) {
    await change({ remove: id });
    expect(await words(turn)).not.toContain(text);
    expect((await call<DataQuestion[]>('GET', '/api/mind/questions?locale=en')).map((item) => item.text)).not.toContain(text);
    await change({ restore: id });
    expect(await after(turn)).toEqual(before);
  }
  // A record that changed since is not asked about as it was.
  app.db.query('UPDATE records SET updated_at = updated_at + 100000000 WHERE id = ?').run(byTitle(app).get('Bills')!);
  expect(await after(turn)).toEqual([]);
  const id = byTitle(app).get('Repairs')!;
  const { token } = await call<{ token: string }>('GET', `/api/records/${id}/erase`);
  await call('POST', `/api/records/${id}/erase`, { token, confirm: true });
  expect(app.store.getSetting('mind.questions')).toBeNull();
  expect(await after(turn)).toEqual([]);
});
