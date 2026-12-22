import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { HistoryStore } from '../src/data/history';
import { MIGRATIONS, openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { listBackups } from '../src/db/upgrade-backup';
import { databasePath } from '../src/paths';
import { memoryKeychain, temporaryHome } from './helpers';

test('an upgrade backs up the old schema and preserves implicit Off', () => {
  const temporary = temporaryHome();
  const filename = databasePath(temporary.home);
  const old = new Database(filename);
  for (const sql of MIGRATIONS.slice(0, 3)) old.exec(sql);
  old.exec('PRAGMA user_version = 3');
  old.close();
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    expect(app.store.getSetting('embeddings.provider')).toBe('off');
    const [backup] = listBackups(temporary.home);
    expect(backup).toBeDefined();
    const copy = new Database(`${temporary.home}/backups/${backup!.name}`, { readonly: true });
    try {
      expect(copy.query('PRAGMA user_version').get()).toEqual({ user_version: 3 });
    } finally {
      copy.close();
    }
  } finally {
    app.close();
    temporary.cleanup();
  }
});

test('restore appends an immutable version and restores the relationship graph', () => {
  const db = openDatabase(':memory:');
  try {
    const store = new Store(db);
    const history = new HistoryStore(store);
    const notes = 'default-notes';
    const [target, source] = store.createRecords(notes, [{ title: 'Target' }, { title: 'Source', body: '[[Target]]' }]);
    const baseline = history.latest(source!.id)!;
    store.updateRecord(source!.id, { title: 'Edited', body: '[[Target]]' });
    expect(db.query('SELECT count(*) AS n FROM link_versions').get()).toEqual({ n: 1 });
    store.deleteRecord(source!.id);
    expect(history.latest(source!.id)?.deleted).toBe(true);
    const restored = history.restore(source!.id, baseline.id);
    const versions = history.list(source!.id).versions;
    expect(restored.data.title).toBe('Source');
    expect(versions).toHaveLength(4);
    expect(versions[0]).toMatchObject({ actor: 'user', kind: 'restore', baseVersion: baseline.id, deleted: false });
    expect(versions.at(-1)).toEqual(baseline);
    expect(baseline).toMatchObject({ kind: 'relationship', lens: { id: 'personal' }, fields: { body: { reason: 'links' } } });
    expect(versions[2]).toMatchObject({ kind: 'edit', lens: { id: 'personal' }, score: expect.any(Number) });
    expect(store.links.links(source!.id).outgoing[0]?.record?.id).toBe(target!.id);
    expect(history.snapshot(notes, Date.now()).records.map((row) => row.recordId)).toContain(source!.id);
  } finally {
    db.close();
  }
});
