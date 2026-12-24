import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ErasePlan } from '../src/data/erase-types';
import type { MindEvent, Overview } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const MINUTE = 60_000;
const WORD = 'zebrafinch';
const COUNT = 400;
type Asked = { prompt: string; format?: { name: string }; still?: () => void; hold?: (most: number) => (cost: number) => void; charged?: (cost: number | null, about: number | null) => void };
let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let now: number;
/** Requests for the picture only, with what each cost. */
let asked: { prompt: string; at: number; usd: number }[];
let during: (() => unknown) | undefined;

function open() {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  // One clock for all, and no pass but those the test runs.
  Object.assign(app.mind, { now: () => now, start: () => {} });
  Object.assign(app.mind.understanding, { now: () => now });
  Object.assign(app.mind.timeline, { now: () => now });
  Object.assign(app.mind.finder, { backlog: () => [] });
  Object.assign(app.generation, { workspaceText: async (request: Asked) => {
    if (request.format?.name !== 'picture') return { text: '{"suggestions":[]}', model: 'm' };
    const usd = request.prompt.length / 1e6;
    // Counted with the most it can cost before it leaves, and with its cost once the reply is there.
    request.still?.();
    const settle = request.hold?.(usd * 2);
    asked.push({ prompt: request.prompt, at: now, usd });
    await during?.();
    settle?.(usd);
    request.charged?.(usd, usd);
    const first = lines(request)[0]!;
    return { model: 'm', text: JSON.stringify({ over: [], summary: `Now it is ${first.title}.`, points: [{ topic: first.title, text: 'It is open.', n: first.n }], questions: [`Who does ${first.title}?`], steps: [`Do ${first.title}`] }) };
  } });
}
const lines = ({ prompt }: { prompt: string }) => prompt.split('\nRecords:\n')[1]!.split('\n').map((line) => JSON.parse(line) as { n: number; title: string });
beforeEach(() => {
  data = temporaryHome();
  now = new Date(2026, 10, 3, 8).getTime();
  [asked, during] = [[], undefined];
  open();
  app.store.setSetting('default.ask.provider', 'google');
  app.store.setSetting('default.ask.model', 'gemini-test');
  // A yes holds for the provider and the place it was given for.
  app.mind.configure({ ai: true });
  app.store.setSetting('mind.aiDaily', '1000');
});
afterEach(() => { app.close(); data.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
/** Deleting reads the clock of the computer, which here is the clock of the test. */
async function erase(id: string) {
  const { token } = await call<ErasePlan>('GET', `/api/records/${id}/erase`);
  const clock = Date.now;
  Date.now = () => now;
  try { await call('POST', `/api/records/${id}/erase`, { token, confirm: true }); } finally { Date.now = clock; }
}
const rows = async () => (await call<{ events: MindEvent[] }>('GET', '/api/mind/timeline?whole=1&limit=200')).events.filter(({ kind }) => kind === 'understood');
const picture = async () => (await call<Overview>('GET', '/api/mind/overview')).brief;
/** One pass a minute, as while Lumen is open. */
const minutes = async (n: number) => { for (let at = 0; at < n; at += 1) { now += MINUTE; await app.mind.run(); } };
const waiting = () => app.mind.understanding.waiting();
/** Every table that still has the word, settings too. */
const holding = () => (app.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
  .filter(({ name }) => JSON.stringify(app.db.query(`SELECT * FROM "${name}"`).all()).includes(WORD)).map(({ name }) => name);

/** 400 records that changed one after the other, long ago. The last one is about the word. */
function project(read: boolean) {
  const ids = app.store.createRecords('default-notes', Array.from({ length: COUNT }, (_, at) => ({ title: at === COUNT - 1 ? `The ${WORD}` : `Note ${at}`, body: 'Some words. '.repeat(20) }))).map(({ id }) => id);
  const start = now - 5 * 86_400_000;
  ids.forEach((id, at) => app.db.query('UPDATE records SET created_at = ?1, updated_at = ?1 WHERE id = ?2').run(start + at, id));
  if (read) app.store.setSetting('mind.ai.cursor', String(start + COUNT));
  return ids;
}
/** A project whose picture is about the last record. */
async function known() {
  const ids = project(true);
  app.db.query('UPDATE records SET updated_at = ? WHERE id = ?').run(now, ids.at(-1)!);
  app.store.setSetting('mind.ai.cursor', String(now - 1));
  await minutes(1);
  expect(await picture()).not.toBeNull();
  // The model writes about the record that goes.
  const saved = JSON.parse(app.store.getSetting('mind.brief')!);
  app.store.setSetting('mind.brief', JSON.stringify({ ...saved, lead: `The ${WORD} matters.`, text: WORD, questions: [`Whose ${WORD}?`], steps: [`Feed the ${WORD}`],
    points: [{ topic: WORD, text: `Near the ${WORD}.`, record: ids[7] }, { topic: 'Gone', text: WORD, record: ids.at(-1) }] }));
  asked = [];
  return ids;
}

test('after a deletion one request writes the picture from a selection, and nothing of the record is anywhere', async () => {
  const ids = await known();
  const before = (await rows()).length;
  await erase(ids.at(-1)!);
  expect(await picture()).toBeNull();
  expect(holding()).toEqual([]);
  expect(app.mind.status().ai.summaryAt).not.toBeNull();
  await minutes(3 * 60);
  expect(asked).toHaveLength(1);
  // What an old point led to goes along although it changed long ago.
  expect(lines(asked[0]!).map(({ title }) => title)).toContain('Note 7');
  expect(lines(asked[0]!)).toHaveLength(80);
  expect(asked[0]!.prompt).toContain('Previous picture:\n""');
  expect(asked[0]!.prompt).not.toContain(WORD);
  expect(holding()).toEqual([]);
  const [row, ...older] = await rows();
  expect(older).toHaveLength(before);
  expect(row).toMatchObject({ count: 80, record: null, summary: { why: 'deleted' } });
  expect((await picture())!.lead).toContain('Note');
  expect(waiting()).toBe(0);
});

test('several deletions in a row and changes in quick succession become one rewrite', async () => {
  const ids = await known();
  for (const id of ids.slice(-4)) { await erase(id); await minutes(1); }
  expect(asked).toHaveLength(0);
  await minutes(30);
  expect(asked).toHaveLength(1);
  for (let minute = 0; minute < 60; minute += 1) {
    app.store.createRecords('default-notes', Array.from({ length: 5 }, (_, at) => ({ title: `New ${minute} ${at}` }))).forEach(({ id }) => app.db.query('UPDATE records SET updated_at = ? WHERE id = ?').run(now, id));
    await minutes(1);
  }
  expect(asked.length).toBeLessThanOrEqual(4);
  const times = asked.map(({ at }) => at);
  expect(times.slice(1).every((at, n) => at - times[n]! >= 20 * MINUTE)).toBe(true);
  // The person need not wait.
  app.store.createRecords('default-notes', [{ title: 'One more' }]).forEach(({ id }) => app.db.query('UPDATE records SET updated_at = ? WHERE id = ?').run(now, id));
  const n = asked.length;
  await app.mind.run(true);
  expect(asked).toHaveLength(n + 1);
  expect((await rows())[0]!.summary!.why).toBe('asked');
});

test('the new picture waits two minutes for more deletions', async () => {
  const ids = await known();
  await minutes(30);
  for (const id of ids.slice(-3)) { await erase(id); await minutes(1); }
  expect(asked).toHaveLength(0);
  expect(await picture()).toBeNull();
  await minutes(1);
  expect(asked).toHaveLength(1);
});

test('a first import shows a picture at once, reads the rest out of sight at the usual pace, and shows it at the end', async () => {
  project(false);
  await minutes(1);
  expect((await rows()).map(({ count, summary }) => [count, summary!.why])).toEqual([[80, 'first']]);
  const first = await picture();
  expect(waiting()).toBe(COUNT - 80);
  await minutes(65);
  // Three more requests, and neither a row nor a word of it on Home.
  expect(asked).toHaveLength(4);
  expect(await rows()).toHaveLength(1);
  expect(await picture()).toEqual(first);
  expect(app.mind.status().ai.usedToday).toBe(4);
  expect(app.mind.status().ai.spent).toBeCloseTo(asked.reduce((sum, { usd }) => sum + usd, 0), 9);
  // Closed and opened again in the middle: it goes on where it was, and not sooner.
  app.close();
  open();
  await minutes(3);
  expect(asked).toHaveLength(4);
  await minutes(20);
  expect(asked).toHaveLength(5);
  expect(waiting()).toBe(0);
  const [row] = await rows();
  expect(row).toMatchObject({ count: COUNT - 80, summary: { why: 'read' } });
  expect(row!.summary!.steps!.map(({ count }) => count)).toEqual([80, 80, 80, 80]);
  expect(row!.summary!.steps![0]!.costUsd).toBeGreaterThan(0);
  expect((await picture())!.ts).toBeGreaterThan(first!.ts);
  // Every record was read, and each once, but for the one each picture was about.
  const read = asked.flatMap((request) => lines(request).map(({ title }) => title));
  expect(new Set(read).size).toBe(COUNT);
  expect(read.length).toBeLessThanOrEqual(COUNT + 4);
});

test('news shows while the rest is still being read, and a deletion takes the hidden picture too', async () => {
  const ids = project(false);
  await minutes(21);
  expect(asked).toHaveLength(2);
  const change = (...some: string[]) => some.forEach((id) => app.db.query('UPDATE records SET updated_at = ? WHERE id = ?').run(now, id));
  change(...ids.slice(100, 105));
  await minutes(20);
  expect((await rows()).map(({ summary }) => summary!.why)).toEqual(['changed', 'first']);
  await minutes(20);
  // The hidden picture holds the word, as if the model had written it there.
  const reading = JSON.parse(app.store.getSetting('mind.ai.reading')!);
  expect(reading.draft).toBeDefined();
  app.store.setSetting('mind.ai.reading', JSON.stringify({ ...reading, draft: { ...reading.draft, lead: WORD, points: [{ topic: WORD, text: WORD, record: ids[3] }] } }));
  const left = waiting();
  await erase(ids.at(-1)!);
  expect(holding()).toEqual([]);
  expect(await picture()).toBeNull();
  await minutes(20);
  expect(asked.at(-1)!.prompt).not.toContain(WORD);
  expect((await rows())[0]!.summary!.why).toBe('deleted');
  // What nobody had read is still to be read, and nothing else is.
  expect(waiting()).toBeLessThanOrEqual(left);
  expect(waiting()).toBeGreaterThan(0);
  await minutes(100);
  expect(waiting()).toBe(0);
});

test('a deletion while the model writes: its reply is thrown away, the request counts, and a new one follows', async () => {
  const ids = await known();
  app.store.createRecords('default-notes', Array.from({ length: 5 }, (_, at) => ({ title: `Fresh ${at}` }))).forEach(({ id }) => app.db.query('UPDATE records SET updated_at = ? WHERE id = ?').run(now + 1, id));
  const { usedToday: used, spent } = app.mind.status().ai;
  during = async () => { during = undefined; await erase(ids.at(-1)!); };
  await minutes(21);
  expect(asked).toHaveLength(1);
  expect(asked[0]!.prompt).toContain(WORD);
  expect(await picture()).toBeNull();
  expect(app.mind.status().ai.usedToday).toBe(used + 1);
  expect(app.mind.status().ai.spent).toBeCloseTo(spent + asked[0]!.usd, 9);
  await minutes(5);
  expect(asked).toHaveLength(2);
  expect(asked[1]!.prompt).not.toContain(WORD);
  expect(holding()).toEqual([]);
  expect((await rows())[0]!.summary!.why).toBe('deleted');
});

test('the same for a picture that is forgotten while the model writes', async () => {
  await known();
  during = async () => { during = undefined; await call('POST', '/api/mind/forget'); };
  app.store.createRecords('default-notes', [{ title: 'Fresh' }]).forEach(({ id }) => app.db.query('UPDATE records SET updated_at = ? WHERE id = ?').run(now + 1, id));
  const { usedToday: used } = app.mind.status().ai;
  await app.mind.run(true);
  expect(asked).toHaveLength(1);
  expect(app.mind.status().ai.usedToday).toBe(used + 1);
  expect(await picture()).toBeNull();
  await minutes(21);
  expect(asked).toHaveLength(2);
  expect((await rows())[0]!.summary!.why).toBe('forgotten');
  expect(asked.at(-1)!.prompt).toContain('Previous picture:\n""');
  expect(lines(asked.at(-1)!)).toHaveLength(80);
});

test('the daily limit, the cost limit and "off" hold after a deletion too', async () => {
  const ids = await known();
  await erase(ids.at(-1)!);
  app.store.setSetting('mind.ai', 'false');
  await minutes(30);
  app.store.setSetting('mind.ai', 'true');
  app.store.setSetting('mind.aiDaily', String(app.mind.status().ai.usedToday));
  await minutes(30);
  app.store.setSetting('mind.aiDaily', '1000');
  app.store.setSetting('mind.aiDailyUsd', '0.000001');
  await minutes(30);
  expect(asked).toEqual([]);
  expect(await picture()).toBeNull();
  // A day with two requests: the third waits for tomorrow.
  app.store.setSetting('mind.aiDailyUsd', 'none');
  app.store.setSetting('mind.ai.cursor', null);
  app.store.setSetting('mind.aiDaily', String(app.mind.status().ai.usedToday + 2));
  await minutes(120);
  expect(asked).toHaveLength(2);
  await minutes(24 * 60 - 60);
  expect(asked.length).toBeGreaterThan(2);
});

test('records that changed in the same moment are all read', async () => {
  const ids = project(false);
  app.db.query('UPDATE records SET updated_at = ?').run(now - MINUTE);
  await minutes(110);
  expect(waiting()).toBe(0);
  expect(new Set(asked.flatMap((request) => lines(request).map(({ title }) => title))).size).toBe(ids.length);
});
