import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { connectedIds, flows, linkTotals } from '../src/mind/connections';
import { whileUnchanged } from '../src/mind/unchanged';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const clean of cleanups.splice(0)) clean(); });
function open() {
  const temporary = temporaryHome();
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  cleanups.push(() => { app.db.close(); temporary.cleanup(); });
  return app.store;
}

test('an answer is kept until the database changes', () => {
  const store = open();
  let reads = 0;
  const count = () => whileUnchanged(store, 'count', () => { reads += 1; return store.listRecords('default-notes').total; });
  expect([count(), count(), reads]).toEqual([0, 0, 1]);
  const [note] = store.createRecords('default-notes', [{ title: 'Harbour' }]);
  expect([count(), count(), reads]).toEqual([1, 1, 2]);
  store.deleteRecords([note!.id]);
  expect(count()).toBe(0);
});

test('nothing read inside a transaction outlives it', () => {
  const store = open();
  const count = () => whileUnchanged(store, 'count', () => store.listRecords('default-notes').total);
  expect(count()).toBe(0);
  expect(() => store.db.transaction(() => {
    store.createRecords('default-notes', [{ title: 'Undone' }]);
    expect(count()).toBe(1);
    throw new Error('undo');
  })()).toThrow('undo');
  expect(count()).toBe(0);
});

test('links are counted by the same rules as before', () => {
  const store = open();
  const [a, b] = store.createRecords('default-notes', [{ title: 'A' }, { title: 'B' }]);
  const [task] = store.createRecords('default-tasks', [{ title: 'Paint', details: '[[A]] and [[B]] and [[Nobody]]' }]);
  const [sample] = store.createRecords('default-notes', [{ title: 'Sample', body: '[[A]] [[Sample]]' }], 'user', undefined, { synthetic: true });
  const [alone] = store.createRecords('default-notes', [{ title: 'Alone' }]);
  expect([...connectedIds(store)].sort()).toEqual([a!.id, b!.id, task!.id, sample!.id].sort());
  expect(connectedIds(store).has(alone!.id)).toBe(false);
  // The profile is a record as well.
  const { n } = store.db.query('SELECT count(*) AS n FROM records WHERE deleted = 0 AND synthetic = 0').get() as { n: number };
  expect(linkTotals(store)).toEqual({ records: n, links: 2, linked: 3 });
  expect(flows(store)).toEqual([
    { source: 'default-notes', target: 'default-tasks', count: 2 },
    { source: 'default-notes', target: 'default-notes', count: 1 },
  ]);
  store.deleteRecords([b!.id]);
  expect(linkTotals(store)).toEqual({ records: n - 1, links: 1, linked: 2 });
});
