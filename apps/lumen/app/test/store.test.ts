import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { statSync } from 'node:fs';
import { openApp } from '../src/app';
import { databasePath } from '../src/paths';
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

describe('store', () => {
  test('starts with the five default collections', () => {
    expect(app.store.listCollections().map((item) => item.id)).toEqual([
      'default-notes',
      'default-tasks',
      'default-contacts',
      'default-events',
      'default-transactions',
    ]);
  });

  test('says when each dataset last changed, and leaves out the ones nobody touched', () => {
    expect(app.store.collectionChanges()).toEqual({});
    const own = app.store.createCollection({ name: 'Books', fields: [{ key: 'name', label: 'Name', type: 'text' }] });
    const [record] = app.store.createRecords('default-notes', [{ title: 'Tea', body: '' }]);
    app.db.query('UPDATE records SET updated_at = 2000 WHERE id = ?').run(record!.id);
    app.db.query('UPDATE collections SET updated_at = 3000 WHERE id = ?').run(own.id);
    expect(app.store.collectionChanges()).toEqual({ 'default-notes': 2000, [own.id]: 3000 });
    // Deleting the only record is a change too.
    app.store.deleteRecord(record!.id);
    expect(app.store.collectionChanges()['default-notes']).toBeGreaterThan(2000);
    app.store.deleteCollection(own.id);
    expect(app.store.collectionChanges()[own.id]).toBeUndefined();
  });

  test('data and device id survive reopening', () => {
    app.store.createRecords('default-notes', [{ title: 'Kept', body: 'text' }]);
    const device = app.store.deviceId;
    app.db.close();
    app = openApp(temporary.home);
    expect(app.store.deviceId).toBe(device);
    expect(app.store.listRecords('default-notes').records[0]?.data.title).toBe('Kept');
  });

  test('the database is readable by its owner only', () => {
    expect(statSync(databasePath(temporary.home)).mode & 0o777).toBe(0o600);
    expect(statSync(temporary.home).mode & 0o777).toBe(0o700);
  });

  test('creates, updates, searches and deletes a record', () => {
    const [record] = app.store.createRecords('default-tasks', [
      { title: 'Ship it', priority: 'high', due_date: '2027-01-31', done: false },
      { title: 'Rest', priority: 'low' },
    ]);
    expect(app.store.listRecords('default-tasks', { search: 'ship' }).total).toBe(1);
    // A field name is not a match.
    expect(app.store.listRecords('default-tasks', { search: 'priority' }).total).toBe(0);
    // Wildcards are literal.
    expect(app.store.listRecords('default-tasks', { search: '%' }).total).toBe(0);

    const updated = app.store.updateRecord(record!.id, { ...record!.data, done: true });
    expect(updated.data.done).toBe(true);
    expect(updated.updatedAt).toBeGreaterThan(record!.updatedAt);

    app.store.deleteRecord(record!.id);
    expect(app.store.listRecords('default-tasks').total).toBe(1);
    const tombstone = app.db
      .query('SELECT data, deleted FROM records WHERE id = ?')
      .get(record!.id) as { data: string; deleted: number };
    expect(tombstone).toEqual({ data: '{}', deleted: 1 });
  });

  test('rejects values that do not fit the fields', () => {
    for (const bad of [
      { title: '' },
      { title: 'x', priority: 'urgent' },
      { title: 'x', due_date: '2027-02-30' },
      { title: 'x', done: 'maybe' },
      { title: 'a'.repeat(2001) },
    ]) {
      expect(() => app.store.createRecords('default-tasks', [bad])).toThrow('invalid_record');
    }
    expect(app.store.listRecords('default-tasks').total).toBe(0);
  });

  test('a batch with one bad record writes nothing', () => {
    expect(() => app.store.createRecords('default-notes', [{ title: 'ok' }, {}])).toThrow();
    expect(app.store.listRecords('default-notes').total).toBe(0);
  });

  test('custom datasets can be created and deleted; defaults cannot', () => {
    const dataset = app.store.createCollection({
      name: 'Products',
      fields: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'price', label: 'Price', type: 'number' },
      ],
    });
    const [product] = app.store.createRecords(dataset.id, [{ name: 'Lamp', price: '12.5' }]);
    expect(product?.data.price).toBe(12.5);
    app.store.deleteCollection(dataset.id);
    expect(() => app.store.getCollection(dataset.id)).toThrow('not_found');
    expect(() => app.store.deleteCollection('default-notes')).toThrow('cannot_delete_default');
  });

  test('rejects duplicate field keys and a choice without options', () => {
    const field = { key: 'a', label: 'A', type: 'text' };
    expect(() => app.store.createCollection({ name: 'x', fields: [field, field] })).toThrow();
    expect(() =>
      app.store.createCollection({ name: 'x', fields: [{ ...field, type: 'choice' }] })
    ).toThrow();
  });
});
