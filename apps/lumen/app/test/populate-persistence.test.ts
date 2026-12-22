import { Database } from 'bun:sqlite';
import { afterEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { HistoryStore } from '../src/data/history';
import { MIGRATIONS, openDatabase } from '../src/db/database';
import { Store, type StoredRecord } from '../src/db/store';
import { exportData, importData } from '../src/domain/data-transfer';
import { askContext } from '../src/generate/ask-context';
import { GenerationService } from '../src/generate/service';
import { coreRoutes } from '../src/server/core-routes';
import { dispatch } from '../src/server/router';
import { populateSaveBody } from '../src/ui/lib/populate/api';
import { temporaryHome } from './helpers';

const notes = 'default-notes';
const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

function fixture(path = ':memory:') {
  const store = new Store(openDatabase(path));
  cleanups.push(() => store.db.close());
  return store;
}

function bulk(store: Store, body: unknown) {
  const routes = coreRoutes({ store, generation: new GenerationService(store, []), dataDir: '', version: '', features: [] });
  return dispatch(routes, new Request(`http://lumen.test/api/collections/${notes}/records/bulk`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
}

async function populate(store: Store, title = 'Sample') {
  const result = await bulk(store, populateSaveBody([{ title }], 'fixture-model')) as { records: StoredRecord[] };
  return result.records[0]!;
}

test('legacy rows stay unmarked, populated rows keep their origin across edits, restore and reopen', async () => {
  const { home, cleanup } = temporaryHome();
  cleanups.push(cleanup);
  const path = join(home, 'records.sqlite');
  const legacy = new Database(path, { create: true });
  try {
    legacy.exec(MIGRATIONS[0]!);
    legacy.run('PRAGMA user_version = 1');
    legacy.run(`INSERT INTO collections (id, kind, name, fields, created_at, updated_at, updated_by)
      VALUES ('default-notes', 'notes', 'Notes', ?, 0, 0, 'fixture')`,
      [JSON.stringify([{ type: 'text', key: 'title', label: 'Title' }])]);
    legacy.run(`INSERT INTO records (id, collection_id, data, created_at, updated_at, updated_by)
      VALUES ('old', 'default-notes', '{"title":"Original"}', 1, 1, 'fixture')`);
  } finally {
    legacy.close();
  }
  const store = new Store(openDatabase(path));
  let sample: StoredRecord;
  try {
    expect(store.getRecord('old').synthetic).toBe(false);
    sample = await populate(store);
    expect(sample.synthetic).toBe(true);
    const history = new HistoryStore(store);
    const version = history.latest(sample.id)!;
    expect(version).toMatchObject({ actor: 'model', model: 'fixture-model' });
    expect(store.updateRecord(sample.id, { title: 'Edited' }).synthetic).toBe(true);
    store.deleteRecord(sample.id);
    expect(history.restore(sample.id, version.id).synthetic).toBe(true);
  } finally {
    store.db.close();
  }
  const reopened = fixture(path);
  expect(reopened.getRecord(sample.id)).toMatchObject({ synthetic: true, data: { title: 'Sample' } });
  expect(reopened.listRecords(notes).records.map((row) => row.synthetic)).toEqual([true, false]);
});

test('ordinary creates, imports and model edits never imply sample origin', async () => {
  const store = fixture();
  for (const meta of [{}, { source: 'import', synthetic: true }, { source: 'generate', model: 'fixture-model' },
    { source: 'generate', synthetic: 'true' }]) {
    const created = await bulk(store, { items: [{ title: 'Ordinary' }], ...meta }) as StoredRecord[];
    expect(created[0]!.synthetic).toBe(false);
    expect(store.updateRecord(created[0]!.id, { title: 'Edited' }, 'fixture-model').synthetic).toBe(false);
  }
});

test('v1 snapshots copy mixed provenance by row, remap ids and accept missing metadata', async () => {
  const store = fixture();
  store.createRecords(notes, [{ title: 'Original' }]);
  const sample = await populate(store);
  const snapshot = JSON.parse(exportData(store).content);
  expect(snapshot.version).toBe(1);
  const entry = snapshot.collections.find((item: { id: string }) => item.id === notes);
  expect(entry.synthetic).toEqual([false, true]);
  expect(entry.records[1]).not.toHaveProperty('synthetic');
  const target = fixture();
  importData(target, JSON.stringify({ ...snapshot, collections: [entry] }));
  const copy = target.listCollections().find((item) => item.kind === 'dataset' && !item.id.startsWith('default-'))!;
  const rows = target.listRecords(copy.id).records;
  expect(rows.map((row) => [row.data.title, row.synthetic])).toEqual([['Sample', true], ['Original', false]]);
  expect(rows[0]!.id).not.toBe(sample.id);
  delete entry.synthetic;
  delete entry.recordIds;
  const old = fixture();
  importData(old, JSON.stringify({ ...snapshot, collections: [entry] }));
  const legacy = old.listCollections().find((item) => item.kind === 'dataset' && !item.id.startsWith('default-'))!;
  expect(old.listRecords(legacy.id).records.map((row) => row.synthetic)).toEqual([false, false]);
  expect(exportData(old).content).not.toContain('"synthetic":');
});

test('invalid flags reject the whole snapshot before any collection is added', async () => {
  const store = fixture();
  await populate(store);
  const snapshot = JSON.parse(exportData(store).content);
  const entry = snapshot.collections.find((item: { id: string }) => item.id === notes);
  snapshot.collections.reverse();
  const before = store.listCollections();
  for (const flags of [null, true, [], [true, false], [1], ['false']]) {
    entry.synthetic = flags;
    expect(() => importData(store, JSON.stringify(snapshot))).toThrow();
    expect(store.listCollections()).toEqual(before);
  }
});

test('AI evidence identifies direct and linked synthetic records outside their editable values', async () => {
  const store = fixture();
  const sample = await populate(store);
  const [real] = store.createRecords(notes, [{ title: 'Original', body: 'See [[Sample]]' }]);
  const direct = askContext(store, [sample], notes, false);
  const linked = askContext(store, [real!], notes);
  expect(direct.lines[0]!.split('{')[0]).toMatch(/synthetic/i);
  expect(linked.lines[0]).not.toMatch(/synthetic/i);
  expect(linked.numbered[1]).toMatchObject({ id: sample.id, linked: true });
  expect(linked.lines[1]!.split('{')[0]).toMatch(/synthetic/i);
});
