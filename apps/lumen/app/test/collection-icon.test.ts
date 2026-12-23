import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { exportData, importData } from '../src/domain/data-transfer';
import { coreRoutes } from '../src/server/core-routes';
import { temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;

beforeEach(() => {
  temporary = temporaryHome();
  app = openApp(temporary.home);
});
afterEach(() => {
  app.db.close();
  temporary.cleanup();
});

const fields = [{ key: 'title', label: 'Title', type: 'text' }];

test('collections keep the kind icon until one is chosen, and the choice survives reopening', () => {
  expect(app.store.getCollection('default-notes').icon).toBeNull();
  const created = app.store.createCollection({ name: 'Reading', fields, icon: 'BookOpen' });
  expect(created.icon).toBe('BookOpen');
  app.store.setCollectionIcon('default-tasks', 'Rocket');
  app.db.close();
  app = openApp(temporary.home);
  expect(app.store.getCollection(created.id).icon).toBe('BookOpen');
  expect(app.store.getCollection('default-tasks').icon).toBe('Rocket');
  expect(app.store.setCollectionIcon('default-tasks', null).icon).toBeNull();
});

test('an icon must be a component name, and a rejected icon changes nothing', () => {
  for (const icon of ['rocket', '<svg>', 'A'.repeat(65), 7, '../x']) {
    expect(() => app.store.setCollectionIcon('default-notes', icon)).toThrow();
  }
  expect(() => app.store.createCollection({ name: 'Bad', fields, icon: 'x y' })).toThrow();
  expect(app.store.listCollections().some((item) => item.name === 'Bad')).toBe(false);
  expect(app.store.getCollection('default-notes').icon).toBeNull();
});

test('choosing an icon adds no dataset history version', () => {
  const versions = () => (app.db.query('SELECT COUNT(*) AS n FROM collection_versions').get() as { n: number }).n;
  const before = versions();
  app.store.setCollectionIcon('default-notes', 'Star');
  expect(versions()).toBe(before);
});

test('the collection route sets name, fields and icon together or not at all', async () => {
  const routes = coreRoutes({ store: app.store } as unknown as Parameters<typeof coreRoutes>[0]);
  const patch = routes.find((route) => route.method === 'PATCH' && route.path === '/api/collections/:id')!;
  const call = async (id: string, body: Record<string, unknown>) =>
    patch.handle({ params: { id }, body } as unknown as Parameters<typeof patch.handle>[0]);
  const dataset = app.store.createCollection({ name: 'Trips', fields });
  expect(await call(dataset.id, { icon: 'Plane' })).toMatchObject({ name: 'Trips', icon: 'Plane' });
  expect(await call(dataset.id, { name: 'Travel', fields, icon: null })).toMatchObject({ name: 'Travel', icon: null });
  await expect(call(dataset.id, { name: 'Lost', icon: 'not valid' })).rejects.toThrow();
  expect(app.store.getCollection(dataset.id)).toMatchObject({ name: 'Travel', icon: null });
  await expect(call(dataset.id, {})).rejects.toThrow();
});

test('dataset snapshots retain custom icons and accept older collections without an icon', () => {
  const dataset = app.store.createCollection({ name: 'Trips', fields, icon: 'Plane' });
  app.store.createRecords(dataset.id, [{ [fields[0]!.key]: 'Harbour' }]);
  const snapshot = JSON.parse(exportData(app.store).content);
  const entry = snapshot.collections.find((item: { id: string }) => item.id === dataset.id);
  expect(entry.icon).toBe('Plane');
  const legacy = { ...entry, id: 'legacy', name: 'Legacy' };
  delete legacy.icon;
  importData(app.store, JSON.stringify({ ...snapshot, collections: [entry, legacy] }), 'add');
  const copies = app.store.listCollections().filter(({ id }) => id !== dataset.id);
  expect(copies.find(({ name }) => name === 'Trips (imported)')?.icon).toBe('Plane');
  expect(copies.find(({ name }) => name === 'Legacy')?.icon).toBeNull();
});

test('invalid imported icons roll back the whole snapshot', () => {
  const before = app.store.listCollections();
  const snapshot = JSON.parse(exportData(app.store).content);
  snapshot.collections.at(-1).icon = '../invalid';
  // Said as what it is, not as something that went wrong.
  expect(() => importData(app.store, JSON.stringify(snapshot))).toThrow('invalid_import');
  expect(app.store.listCollections()).toEqual(before);
});
