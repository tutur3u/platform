import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { recordsBehind, wasOffered } from '../src/questions/behind';
import type { DataQuestion, TourStop } from '../src/questions/types';
import { dispatch } from '../src/server/router';
import { byTitle, club, pass, readFolder } from './data-questions-world';
import { fakeStudio } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';

let homes: ReturnType<typeof temporaryHome>[];
let app: ReturnType<typeof openApp>;
let studio: ReturnType<typeof fakeStudio>;
beforeEach(async () => {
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
const tour = (more = '', locale = 'en') => call<TourStop[]>('GET', `/api/mind/questions/tour?locale=${locale}${more}`);
const kinds = async () => (await tour()).map(({ kind }) => kind);
const ask = (question: string) => {
  app.db.query("INSERT OR IGNORE INTO chat_threads (id, title, pinned, scope, provider, model, created_at, updated_at) VALUES ('chat', 'x', 0, '{\"kind\":\"all\"}', NULL, NULL, 1, 1)").run();
  app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, 'chat', (SELECT count(*) + 1 FROM chat_turns), ?, 'x', '[]', 'p', 'm', 1)").run(question, question);
};

test('the walk goes through one finding of each kind, with the lines as they stand in the records, and sends nothing', async () => {
  const stops = await tour();
  expect(stops.length).toBeGreaterThan(3);
  expect(stops.length).toBeLessThanOrEqual(6);
  expect(new Set(stops.map(({ kind }) => kind)).size).toBe(stops.length);
  expect(stops.map(({ kind }) => kind)).toContain('rhythm');
  const ids = byTitle(app);
  const names = Object.keys(club()).map((path) => path.split('/')[1]!.replace(/\.\w+$/, ''));
  for (const { question, lines } of stops) {
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(4);
    for (const { record, collection, title, text } of lines) {
      expect([ids.get(title), collection]).toEqual([record, 'mind-library']);
      expect(names).toContain(title);
      expect(text).not.toBe('');
    }
    // It can be asked from there, and its records go along.
    expect(wasOffered(app.store, question.text)).toBe(true);
    expect(recordsBehind(app.store, question.text)).toEqual(expect.arrayContaining(question.from));
  }
  // What the late rowers share stands in another file than their days.
  const shared = stops.find(({ kind }) => kind === 'rhythm')!.lines;
  expect(shared.map(({ text }) => text).join('\n')).toContain('North ferry');
  expect(new Set(shared.map(({ record }) => record)).size).toBeGreaterThan(1);
  expect(await tour()).toEqual(stops);
  expect(await tour('', 'vi')).toEqual([]);
  expect(studio.state.chats).toHaveLength(0);
});

test('a walk through some datasets shows nothing from outside them', async () => {
  expect(await tour('&collections=default-notes')).toEqual([]);
  expect((await tour('&collections=mind-library')).length).toBeGreaterThan(3);
});

test('what was asked, taken away or changed since is not on the walk, and an erase ends it', async () => {
  const [first, second] = await tour();
  await call('POST', '/api/mind/questions', { remove: first!.question.id });
  ask(second!.question.text);
  const texts = (await tour()).map(({ question }) => question.text);
  expect(texts.length).toBeGreaterThan(0);
  for (const gone of [first!, second!]) expect(texts).not.toContain(gone.question.text);
  const bills = byTitle(app).get('Bills')!;
  app.db.query('UPDATE records SET updated_at = updated_at + 100000000 WHERE id = ?').run(bills);
  for (const { question, lines } of await tour()) {
    expect(question.from).not.toContain(bills);
    expect(lines.map(({ record }) => record)).not.toContain(bills);
  }
  const id = byTitle(app).get('Repairs')!;
  const { token } = await call<{ token: string }>('GET', `/api/records/${id}/erase`);
  await call('POST', `/api/records/${id}/erase`, { token, confirm: true });
  expect(await kinds()).toEqual([]);
});

test('after a new start the walk still has the questions of the list, without lines', async () => {
  const list = (await call<DataQuestion[]>('GET', '/api/mind/questions?locale=en')).map(({ text }) => text);
  app.close();
  app = openApp(homes[0]!.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: studio.fetcher });
  const stops = await tour();
  expect(stops.length).toBeGreaterThan(0);
  for (const { question, lines } of stops) { expect(list).toContain(question.text); expect(lines).toEqual([]); }
});
