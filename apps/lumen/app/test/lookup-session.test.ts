import { afterEach, expect, test } from 'bun:test';
import { RelationshipStore } from '../src/db/relationships';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { RecordReader } from '../src/lookups/reader';
import { LookupSession } from '../src/lookups/session';
import { type Asked, CHAT_LOOKUPS, type LookupLimits } from '../src/lookups/types';
import { Organizations } from '../src/profile/organizations';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** What code around an answer does with a session, without a model. */
function kiosk(limits?: LookupLimits, asked: Partial<Asked> = {}, embeddings?: ConstructorParameters<typeof RecordReader>[1]) {
  const store = new Store(openDatabase(':memory:'));
  cleanup.push(() => store.db.close());
  const tea = store.createCollection({ name: 'Teas', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'note', label: 'Note', type: 'text' }] }).id;
  const add = (name: string, note: string) => store.createRecords(tea, [{ name, note }], 'user')[0]!.id;
  const smoked = add('Smoked pine', 'From the north slope.');
  const amber = add('Amber leaf', 'Sold in tins.');
  const stop = new AbortController();
  const session = new LookupSession(store, new RecordReader(store, embeddings), { scope: { kind: 'all' }, heard: 'Which tea?', locale: 'en', ...asked },
    { numbers: new Map(), whole: new Map(), sources: [] }, stop.signal, undefined, limits);
  cleanup.push(() => session.close());
  return { store, session, smoked, amber, stop };
}

test('a record that changes between two lookups comes again, under the same number and with the newer version', async () => {
  const { store, session, smoked } = kiosk();
  await session.call('search_records', { query: 'Smoked pine' });
  const first = session.records.find(({ id }) => id === smoked)!;
  store.updateRecord(smoked, { name: 'Smoked pine', note: 'Sold out until May.' });
  const again = await session.call('search_records', { query: 'Smoked pine tea' });
  expect(again).toMatchObject({ newerThanBefore: `[${first.number}]` });
  expect(JSON.stringify(again)).toContain('Sold out until May');
  const now = session.records.filter(({ id }) => id === smoked);
  expect(now).toEqual([{ ...first, version: expect.any(Number) }]);
  expect(now[0]!.version).toBeGreaterThan(first.version);
  // Without a change it is not sent a second time.
  expect(await session.call('search_records', { query: 'Smoked pine' })).toMatchObject({ records: 'Nothing new.' });
});

test('a connection that a person made comes with its id, its revision and who made it', async () => {
  const { store, session, smoked, amber } = kiosk();
  const { relationship } = new RelationshipStore(store.db, store.links).create({ sourceId: smoked, targetId: amber, label: 'goes with' });
  await session.call('search_records', { query: 'Smoked pine' });
  const { number } = session.records.find(({ id }) => id === smoked)!;
  expect(JSON.stringify(await session.call('linked_records', { record: number }))).toContain('goes with');
  expect(session.links).toEqual([{ from: smoked, to: amber, label: 'goes with', id: relationship.id, revision: relationship.updatedAt, by: 'user' }]);
});

test('whoever asks, one message has one number of lookups, and only what was shown can be opened', async () => {
  const { session, smoked } = kiosk({ lookups: 3, rounds: 3, chars: 40_000, ms: 20_000 });
  // Neither an id nor a number that nobody was given.
  expect(await session.call('open_record', { record: smoked })).toMatchObject({ error: expect.stringContaining('no such record') });
  expect(await session.call('open_record', { record: 1 })).toMatchObject({ error: expect.stringContaining('no such record') });
  expect(session.left).toBe(1);
  expect(await session.call('search_records', { query: 'Amber leaf' })).toMatchObject({ last: expect.any(String) });
  expect(session.left).toBe(0);
  expect(await session.call('search_records', { query: 'Smoked pine' })).toMatchObject({ error: expect.stringContaining('last lookup') });
});

test('a record that is deleted after it was read stops the next request', async () => {
  const { store, session, smoked } = kiosk();
  await session.call('search_records', { query: 'Smoked pine' });
  session.check();
  store.deleteRecord(smoked);
  expect(() => session.check()).toThrow('record_erased');
  expect(await session.call('open_record', { record: 1 })).toMatchObject({ error: expect.any(String) });
});

test('it works without a chat and without a question, for the datasets that are named', async () => {
  const scope = { kind: 'collections' as const, ids: [] as string[] };
  const { store, session, smoked } = kiosk(undefined, { scope, heard: '' });
  scope.ids.push(store.getRecord(smoked).collectionId);
  const cups = store.createCollection({ name: 'Cups', fields: [{ key: 'name', label: 'Name', type: 'text' }] }).id;
  const cup = store.createRecords(cups, [{ name: 'Smoked pine cup' }], 'user')[0]!.id;
  new RelationshipStore(store.db, store.links).create({ sourceId: smoked, targetId: cup, label: 'served in' });
  const found = JSON.stringify(await session.call('search_records', { query: 'Smoked pine' }));
  expect(found).toContain('From the north slope');
  const { number } = session.records.find(({ id }) => id === smoked)!;
  const opened = JSON.stringify(await session.call('open_record', { record: number }));
  expect(opened).toContain('From the north slope');
  const linked = JSON.stringify(await session.call('linked_records', { record: number }));
  expect(linked).toContain('Nothing was found');
  expect(found + opened + linked).not.toContain('cup');
});

/** Two organizations of the person, a record of each, and a link between them. Every one of them has a number already. */
function shops(heard: string) {
  const kit = kiosk(undefined, { heard });
  const { store } = kit;
  const organizations = new Organizations(store);
  const [fern, kite] = ['Fernlight Studio', 'Kite Trust'].map((name) => organizations.create({ name, status: 'active' }).id) as [string, string];
  const { collectionId } = store.getRecord(kit.smoked);
  const add = (name: string, note: string) => store.createRecords(collectionId, [{ name, note }], 'user')[0]!.id;
  const lamp = add('Lamp oil', 'Kept in the cellar.');
  const knots = add('Knot book', 'Read before dawn.');
  const links = new RelationshipStore(store.db, store.links);
  for (const [sourceId, targetId] of [[lamp, fern], [knots, kite], [fern, kite], [lamp, knots]] as const) links.create({ sourceId, targetId, label: 'belongs to' });
  const ids = [fern, kite, lamp, knots];
  const session = new LookupSession(store, new RecordReader(store), { scope: { kind: 'all' }, heard, locale: 'en' },
    { numbers: new Map(ids.map((id, at) => [id, at + 1])), whole: new Map(), sources: ids.map((id) => ({ ...store.links.describe(id)!, linked: false })) }, new AbortController().signal);
  cleanup.push(() => session.close());
  const call = async (name: string, record: number) => JSON.stringify(await session.call(name, { record }));
  return { store, session, links, ids, call };
}

test('an organization the person left out stays out by its number, its records by theirs, and no connection names it', async () => {
  const { call } = shops('What does Fernlight Studio keep?');
  for (const name of ['open_record', 'linked_records', 'record_history']) for (const number of [2, 4]) expect(await call(name, number)).toContain('no such record');
});
test('nor does one that is read say what it is connected with there', async () => {
  const { call } = shops('What does Fernlight Studio keep?');
  const opened = await call('open_record', 3);
  expect(opened).toContain('Kept in the cellar');
  expect(opened).not.toContain('Read before dawn');
  const linked = await call('linked_records', 3) + await call('linked_records', 1);
  expect(linked).toContain('Fernlight Studio');
  expect(linked).not.toMatch(/Kite Trust|Knot book/);
});
test('without a name all of it is there', async () => {
  const { call } = shops('What do we keep?');
  expect(await call('open_record', 4)).toContain('Read before dawn');
  expect(await call('linked_records', 1)).toContain('Kite Trust');
});
test('a record that comes to belong to an organization the person left out stops the next request', () => {
  const { session, store, ids: [, kite, lamp] } = shops('What does Fernlight Studio keep?');
  expect(() => session.check()).not.toThrow();
  store.db.query('DELETE FROM record_relationships WHERE source_id = ?').run(lamp!);
  new RelationshipStore(store.db, store.links).create({ sourceId: lamp!, targetId: kite!, label: 'belongs to' });
  expect(() => session.check()).toThrow('record_erased');
});

test('a record from outside the datasets is not opened by its number', async () => {
  const { store, session: open, smoked } = kiosk();
  open.close();
  const cups = store.createCollection({ name: 'Cups', fields: [{ key: 'name', label: 'Name', type: 'text' }] }).id;
  const cup = store.createRecords(cups, [{ name: 'Blue cup' }], 'user')[0]!.id;
  const session = new LookupSession(store, new RecordReader(store), { scope: { kind: 'collections', ids: [store.getRecord(smoked).collectionId] }, heard: 'Tea?', locale: 'en' },
    { numbers: new Map([[smoked, 1], [cup, 2]]), whole: new Map(), sources: [smoked, cup].map((id) => ({ ...store.links.describe(id)!, linked: id === cup })) }, new AbortController().signal);
  cleanup.push(() => session.close());
  for (const name of ['open_record', 'linked_records', 'record_history']) expect(await session.call(name, { record: 2 })).toMatchObject({ error: expect.stringContaining('no such record') });
  expect(await session.call('open_record', { record: 1 })).toMatchObject({ records: expect.stringContaining('north slope') });
});

test('all results together have a limit, also when each one is small enough', async () => {
  const { session } = kiosk({ ...CHAT_LOOKUPS, chars: 150 });
  expect(await session.call('search_records', { query: 'Smoked pine Amber leaf' })).toMatchObject({ error: expect.stringContaining('last lookup') });
  expect(CHAT_LOOKUPS).toEqual({ lookups: 6, rounds: 3, chars: 40_000, ms: 20_000 });
});
test('a lookup that takes too long is given up, and the answer goes on', async () => {
  const hangs = { rankQuestion: (...given: unknown[]) => new Promise<never>((_, no) => { const signal = given.find((item) => item instanceof AbortSignal)!; signal.addEventListener('abort', () => no(signal.reason)); }) };
  const { session, stop } = kiosk({ ...CHAT_LOOKUPS, ms: 30 }, {}, hangs as never);
  expect(await session.call('search_records', { query: 'Smoked pine' })).toMatchObject({ error: expect.stringContaining('could not be looked up') });
  expect(stop.signal.aborted).toBe(false);
}, 5_000);
test('a list that ends at the most Lumen counts says that there are at least so many', async () => {
  const { store, session, smoked } = kiosk();
  const cups = store.createCollection({ name: 'Cups', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'tea', label: 'Tea', type: 'relation', target: store.getRecord(smoked).collectionId }] }).id;
  const add = (count: number) => store.createRecords(cups, Array.from({ length: count }, (_, n) => ({ name: `Cup ${n}`, tea: smoked })), 'user');
  add(100);
  await session.call('search_records', { query: 'Smoked pine' });
  const { number } = session.records.find(({ id }) => id === smoked)!;
  expect(JSON.stringify(await session.call('linked_records', { record: number }))).toContain('(40 more connections not shown)');
  add(300);
  expect(JSON.stringify(await session.call('linked_records', { record: number }))).toContain('(at least 140 more connections not shown)');
});

test('a record of which only the name was shown is kept with the answer too', async () => {
  const { store, session: open, smoked, amber } = kiosk();
  open.close();
  new RelationshipStore(store.db, store.links).create({ sourceId: smoked, targetId: amber, label: 'goes with' });
  const session = new LookupSession(store, new RecordReader(store), { scope: { kind: 'all' }, heard: 'Tea?', locale: 'en' },
    { numbers: new Map([[smoked, 1]]), whole: new Map(), sources: [{ ...store.links.describe(smoked)!, linked: false }] }, new AbortController().signal);
  cleanup.push(() => session.close());
  await session.call('linked_records', { record: 1 });
  expect(session.kept({ at: 1, edges: 0, records: [], named: [], start: null })).toMatchObject({ records: [], named: [amber] });
});
