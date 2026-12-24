import { afterEach, expect, test } from 'bun:test';
import { talk } from './talk';
import { sendsAll } from '../src/generate/widest';
import { evidenceFor } from '../src/retrieval/context';
import { WIDE_TOKENS } from '../src/retrieval/pick';
import { Facts } from '../src/facts/service';
import { QUESTIONS } from '../src/questions/behind';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** One log that fits the question best, others that share fewer of its words, and newer notes that share none. */
function harbour() {
  const own = talk(cleanup);
  const { store } = own.app;
  const files = store.createCollection({ name: 'Files', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'body', label: 'Body', type: 'longtext' }] }).id;
  const long = (words: string) => `${words} ${'Ropes were coiled and planks were swept. '.repeat(120)}`;
  store.createRecords(files, [
    { title: 'Minutes', body: 'The copper lantern on the north quay failed on Tuesday because its battery was flat.' },
    ...Array.from({ length: 12 }, (_, n) => ({ title: `Watch book ${n}`, body: long(`Tuesday, round ${n}.\nThe quay was wet.\nA battery was carried in.`) })),
    ...Array.from({ length: 40 }, (_, n) => ({ title: `Recipe ${n}`, body: long(`Soup ${n}.`) })),
  ], 'import');
  return own;
}
const question = 'Why did the copper lantern on the north quay fail on Tuesday, and who carried a new battery there afterwards?';
const titles = (text: string, name: string) => new Set(text.match(new RegExp(`${name} \\d+`, 'g'))).size;

test('a model with room to spare also gets the weaker matches, after the best one', async () => {
  const { ask, open } = harbour();
  const { last } = await ask(open(), question);
  expect(titles(last, 'Watch book')).toBe(12);
  expect(last.indexOf('its battery was flat')).toBeLessThan(last.indexOf('Watch book'));
});

test('a local model keeps to the best matches', async () => {
  const { ask, open } = harbour();
  const { last } = await ask(open(), question, 'Yes.', { provider: 'local' });
  expect(last).toContain('its battery was flat');
  expect(titles(last, 'Watch book')).toBeLessThan(8);
});

const fields = [{ key: 'title', label: 'Title', type: 'text' as const }, { key: 'body', label: 'Body', type: 'longtext' as const }];
const lantern = (count: number) => Array.from({ length: count }, (_, n) => ({ title: `Report ${n}`, body: `The copper lantern battery, part ${n}. ${'Ropes were coiled and planks were swept. '.repeat(75)}` }));

test('the room to spare takes no place from records that the person chose', async () => {
  const { ask, open, app } = talk(cleanup);
  const ids = app.store.createRecords(app.store.createCollection({ name: 'Files', fields }).id, lantern(25), 'import').map(({ id }) => id);
  const chat = { kind: 'records' as const, ids };
  const local = titles((await ask(open(chat), question, 'Yes.', { provider: 'local' })).last, 'Report');
  expect(local).toBeGreaterThan(20);
  expect(titles((await ask(open(chat), question)).last, 'Report')).toBe(local);
});

test('longer passages leave out neither a match nor a linked record', async () => {
  const { ask, open, app: { store } } = talk(cleanup);
  const files = store.createCollection({ name: 'Files', fields: [...fields, { key: 'boat', label: 'Boat', type: 'relation', target: 'default-notes' }] }).id;
  const boats = store.createRecords('default-notes', Array.from({ length: 4 }, (_, n) => ({ title: `Ferry ${n}`, body: 'Sails at noon. '.repeat(90) })));
  store.createRecords(files, lantern(45).map((record, n) => ({ ...record, boat: boats[n % 4]!.id })), 'import');
  const small = (await ask(open(), 'copper lantern battery', 'Yes.', { provider: 'local' })).last;
  const wide = (await ask(open(), 'copper lantern battery')).last;
  const named = (text: string) => new Set(text.match(/(?:Report|Ferry) \d+/g));
  expect(named(small).size).toBeGreaterThan(20);
  expect([...named(small)].filter((title) => !named(wide).has(title))).toEqual([]);
});

/** Every record and every fact in a request. */
const parts = (text: string) => ({ records: new Set(text.match(/(?:Report|Ferry) \d+/g)), facts: [...text.matchAll(/ facts (\[.*\])$/gm)].reduce((sum, [, list]) => sum + (JSON.parse(list!) as unknown[]).length, 0) });
const wordy = 'Ropes were coiled and planks were swept. '.repeat(60);

test('the room to spare takes no place from facts, nor from records that come after them', async () => {
  const { ask, open, app: { store } } = talk(cleanup);
  const files = store.createCollection({ name: 'Files', fields: [...fields, { key: 'boat', label: 'Boat', type: 'relation', target: 'default-notes' }] }).id;
  const [boat] = store.createRecords('default-notes', [{ title: 'Ferry 1', body: 'Sails at noon.' }]);
  const ids = store.createRecords(files, Array.from({ length: 45 }, (_, n) => ({ title: `Report ${n}`, body: `The copper lantern battery, part ${n}. ${wordy}`, boat: boat!.id })), 'import').map(({ id }) => id);
  const facts = new Facts(store);
  for (const [n, id] of ids.entries()) for (let at = 0; at < 10; at += 1) facts.add(id, { label: `Label ${at}`, value: `Value ${n} ${at} berth crate berth crate` });
  const small = parts((await ask(open(), question, 'Yes.', { provider: 'local' })).last);
  const wide = parts((await ask(open(), question)).last);
  expect(small.records.size).toBeGreaterThan(10);
  expect(small.facts).toBeGreaterThan(20);
  expect([...small.records].filter((title) => !wide.records.has(title))).toEqual([]);
  expect(wide.facts).toBeGreaterThanOrEqual(small.facts);
});

test('the room to spare takes no place from records full of quotes that name long links', async () => {
  const { ask, open, app: { store } } = talk(cleanup);
  const files = store.createCollection({ name: 'Files', fields: [...fields, { key: 'boat', label: 'Boats', type: 'relation', target: 'default-notes' }] }).id;
  const boats = store.createRecords('default-notes', Array.from({ length: 6 }, (_, n) => ({ title: `Ferry ${n} ${'of the long name '.repeat(9)}`, body: 'Sails at noon.' }))).map(({ id }) => id);
  store.createRecords(files, Array.from({ length: 45 }, (_, n) => ({ title: `Report ${n}`, body: `The copper lantern battery, part ${n}. ${'"rope": "coil", '.repeat(160)}`, boat: [0, 1, 2, 3].map((at) => boats[(n + at) % 6]).join(',') })), 'import');
  const small = parts((await ask(open(), 'copper lantern battery', 'Yes.', { provider: 'local' })).last);
  const wide = parts((await ask(open(), 'copper lantern battery')).last);
  expect(small.records.size).toBeGreaterThan(15);
  expect([...small.records].filter((title) => !wide.records.has(title))).toEqual([]);
});

test('the note about records that may be the same stays when more matches go along', async () => {
  const { ask, open, app: { store } } = talk(cleanup);
  const files = store.createCollection({ name: 'Files', fields }).id;
  const report = 'The Copper Lantern report of the north keeper on Tuesday: somebody carried a battery along the quay afterwards and saw duplicates.';
  store.createRecords(files, [
    { title: 'Copper Lantern report A', body: report },
    { title: 'Copper Lantern reports A', body: `${report} It was late.` },
    // Only the wider request finds these two, and the whole title of the first stands in the question.
    { title: 'Quay', body: 'Wood and stone. Somebody painted a battery.' },
    { title: 'Quays', body: 'Stone and wood. A battery was painted by somebody.' },
    ...Array.from({ length: 10 }, (_, n) => ({ title: `Watch ${n}`, body: `Somebody saw it. The battery was wet. ${'Ropes were coiled. '.repeat(50)}` })),
    ...Array.from({ length: 60 }, (_, n) => ({ title: `Recipe ${n}`, body: `Soup ${n}. ${'Ropes were coiled. '.repeat(65)}` })),
  ], 'import');
  const { last } = await ask(open(), 'Are there duplicates of the Copper Lantern report? I saw the north keeper write one on Tuesday, and somebody carried a battery along the quay afterwards.');
  expect(last).toContain('Wood and stone. Somebody painted a battery.');
  expect(last).toMatch(/Possible duplicates[\s\S]*\n\[1\] and \[2\]: a similar name/);
});

test('a wider request with a cut list of connections is not taken', () => {
  const given = (ids: string[], connections?: number) => ({ at: 0, edges: 0, records: ids.map((id) => ({ id, version: 1 })), named: [], start: null, ...(connections === undefined ? {} : { connections }) });
  expect(sendsAll(given(['a']), given(['a', 'b']))).toBe(true);
  expect(sendsAll(given(['a']), given(['a', 'b'], 200))).toBe(false);
  expect(sendsAll(given(['a'], 200), given(['a', 'b'], 200))).toBe(false);
  expect(sendsAll(given(['a'], 200), given(['a', 'b']))).toBe(true);
});

test('the room to spare takes no place from the records behind a question that Lumen offered', async () => {
  const { ask, open, app: { store } } = harbour();
  const from = store.createRecords('default-notes', Array.from({ length: 14 }, (_, n) => ({ title: `Tide table ${n}`, body: 'High water comes at noon.' }))).map(({ id }) => id);
  store.db.query('UPDATE records SET updated_at = 1 WHERE id IN (SELECT value FROM json_each(?))').run(JSON.stringify(from));
  expect(titles((await ask(open(), question)).last, 'Tide table')).toBeLessThan(14);
  store.setSetting(QUESTIONS, JSON.stringify({ items: [{ text: question, from, role: 'gap' }] }));
  const small = (await ask(open(), question, 'Yes.', { provider: 'local' })).last;
  const wide = (await ask(open(), question)).last;
  const named = (text: string) => new Set(text.match(/(?:Tide table|Watch book|Recipe) \d+/g));
  expect([titles(small, 'Tide table'), titles(wide, 'Tide table')]).toEqual([14, 14]);
  expect([...named(small)].filter((title) => !named(wide).has(title))).toEqual([]);
  expect(wide.length).toBeGreaterThan(small.length + 1_000);
});

test('records that only changed lately take no place from a weaker match', () => {
  const { app: { store } } = talk(cleanup);
  const files = store.createCollection({ name: 'Files', fields }).id;
  const add = (records: { title: string; body: string }[]) => store.createRecords(files, records, 'import');
  const best = add([{ title: 'Minutes', body: 'The copper lantern on the north quay failed on Tuesday because its battery was flat.' }]);
  const weaker = add(Array.from({ length: 12 }, (_, n) => ({ title: `Watch book ${n}`, body: `Tuesday, round ${n}. The quay was wet. A battery was carried in.` })));
  const changed = add(Array.from({ length: 26 }, (_, n) => ({ title: `Recipe ${n}`, body: `Soup ${n}.` })));
  const wide = evidenceFor(store, [...best, ...weaker, ...changed], question, 'hybrid', [], { tokens: WIDE_TOKENS, first: changed }).widen(37_500);
  const sent = new Set(wide.selected.map(({ id }) => id));
  expect([...best, ...changed, ...weaker].filter(({ id }) => !sent.has(id))).toEqual([]);
});
