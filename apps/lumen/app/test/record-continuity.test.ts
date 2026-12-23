import { expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { RelationshipHistory } from '../src/data/relationship-history';
import { RelationshipStore } from '../src/db/relationships';
import { exportData, importData } from '../src/domain/data-transfer';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

function fixture() {
  const temp = temporaryHome();
  const app = openApp(temp.home, { keychain: memoryKeychain() });
  const { store } = app;
  const links = new RelationshipStore(store.db, store.links);
  const notes = 'default-notes';
  const sample = store.createRecords(notes, [{ title: 'Harbor' }], 'model', 'example', { synthetic: true })[0]!;
  const real = store.createRecords(notes, [{ title: 'Partner' }])[0]!;
  links.create({ sourceId: sample.id, targetId: real.id, label: 'client of' });
  const call = <T>(path: string, body?: unknown) => dispatch(app.routes, new Request('http://localhost/api/' + path, {
    method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })) as Promise<T>;
  return { store, links, sample, real, notes, call, close: () => { app.close(); temp.cleanup(); } };
}

test('duplicates retain sample flags and Undo restores the original IDs, links and history once', async () => {
  const { call, sample, real, links, store, close } = fixture();
  try {
    const ids = [sample.id, real.id];
    const copies = await call<typeof sample[]>('records/duplicate', { ids });
    expect(copies.map((row) => row.synthetic)).toEqual([true, false]);
    expect(copies[0]!.id).not.toBe(sample.id);
    const { undo } = await call<{ undo: unknown[] }>('records/delete', { ids: [...ids, 'missing'], withUndo: true });
    expect(links.edges()).toEqual([]);
    const restored = await call<typeof sample[]>('records/undo-delete', { items: undo });
    expect(restored.map((row) => row.id)).toEqual(ids);
    expect(restored[0]?.synthetic).toBe(true);
    expect(links.forRecord(real.id)[0]?.record.id).toBe(sample.id);
    store.updateRecord(real.id, { title: 'Latest' });
    await expect(call('records/undo-delete', { items: undo })).rejects.toThrow('history_deleted_version');
    expect(store.getRecord(real.id).data.title).toBe('Latest');
  } finally { close(); }
});

test('the graph and the downloaded snapshot read the historical record with its sample flag', async () => {
  const { call, sample, notes, store, close } = fixture();
  try {
    const row = store.db.query('SELECT max(ts) AS at FROM record_versions').get() as { at: number };
    const snapshot = await call<{ records: { recordId: string; synthetic: boolean }[] }>('collections/' + notes + '/snapshot', { at: row.at });
    expect(snapshot.records.find((item) => item.recordId === sample.id)?.synthetic).toBe(true);
    store.updateRecord(sample.id, { title: 'Edited' });
    store.db.query('UPDATE record_versions SET ts = ? WHERE id = (SELECT MAX(id) FROM record_versions)').run(row.at + 1);
    const past = await call('records/' + sample.id + '/history/at?at=' + row.at);
    expect(past).toMatchObject({ data: { title: 'Harbor' }, synthetic: true, collection: { id: notes } });
    expect(store.getRecord(sample.id).data.title).toBe('Edited');
  } finally { close(); }
});

test('JSON transfers copy direct links only between fresh IDs and roll back dangling references', () => {
  const { store, links, sample, real, close } = fixture();
  try {
    const { content } = exportData(store);
    importData(store, content, 'add');
    const copied = links.edges().find((edge) => edge.source !== sample.id)!;
    expect(copied.label).toBe('client of');
    expect(copied.target).not.toBe(real.id);
    expect(store.getRecord(copied.source).synthetic).toBe(true);
    expect(store.getRecord(copied.target).data.title).toBe('Partner');
    const damaged = JSON.parse(content);
    damaged.relationships[0].target = copied.target;
    const before = store.listCollections();
    expect(() => importData(store, JSON.stringify(damaged), 'add')).toThrow('invalid_import');
    expect(store.listCollections()).toEqual(before);
    expect(links.edges()).toHaveLength(2);
  } finally { close(); }
});

test('restoring a target reconnects existing incoming fields and preserves independent unlabelled links on transfer', async () => {
  const { store, sample, links, call, close, notes } = fixture();
  try {
    const group = store.createCollection({ name: 'Related', fields: [
      { key: 'title', type: 'text', label: 'Title' }, { key: 'ref', type: 'relation', target: notes, label: 'Related' },
    ] });
    const source = store.createRecords(group.id, [{ title: 'Sponsor' }])[0]!;
    links.create({ sourceId: source.id, targetId: sample.id });
    store.updateRecord(source.id, { title: 'Sponsor', ref: sample.id });
    const { undo } = await call<{ undo: unknown[] }>('records/delete', { ids: [sample.id], withUndo: true });
    await call('records/undo-delete', { items: undo });
    expect(store.links.links(sample.id).incoming.some((edge) => edge.record.id === source.id)).toBe(true);
    importData(store, exportData(store).content, 'add');
    const copy = links.edges().find((item) => !item.label && item.source !== source.id)!;
    expect(copy.target).not.toBe(sample.id);
    expect(store.links.links(copy.target).incoming.some((edge) => edge.record.id === copy.source)).toBe(true);
  } finally { close(); }
});

test('relationship timeline tracks relabels, prevents stale undo and identifies baseline-only nodes', () => {
  const { store, links, sample, real, close } = fixture();
  try {
    const history = new RelationshipHistory(store.db);
    const made = links.forRecord(sample.id)[0]!;
    const edited = links.relabel(made.id, 'supplier');
    expect(() => links.remove(made.id, made.updatedAt)).toThrow('learning_stale');
    expect(history.frame(0, made.createdAt).edges[0]?.field).toBe('~client of');
    expect(history.frame(0, edited.updatedAt).edges[0]?.field).toBe('~supplier');
    store.deleteRecord(real.id);
    store.db.query('UPDATE record_versions SET ts = ? WHERE id = (SELECT MAX(id) FROM record_versions)').run(edited.updatedAt + 2);
    const comparison = history.frame(0, edited.updatedAt + 3, made.createdAt);
    expect(comparison.edges[0]?.state).toBe('removed');
    expect(comparison.baseline).toEqual({ at: made.createdAt, ids: [real.id] });
  } finally { close(); }
});

test('the start of the link history comes without records or links', async () => {
  const { call, close } = fixture();
  try {
    const whole = await call<{ start: number; edges: unknown[] }>('data/relationships');
    const brief = await call<{ start: number; edges: unknown[]; graph: { nodes: unknown[] } }>('data/relationships?only=start');
    expect(whole.edges).toHaveLength(1);
    expect([brief.start, brief.edges, brief.graph.nodes]).toEqual([whole.start, [], []]);
  } finally { close(); }
});
