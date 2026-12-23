import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { ConvertUndo } from '../src/data/convert';
import type { DeletedRecord, ErasePlan, EraseResult } from '../src/data/erase-types';
import type { StoredRecord } from '../src/db/store';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

// A moved record leaves a deleted one behind that holds the same text. Deleting for good takes that one too.
const WORD = 'zebrafinch';
const [NOTES, CONTACTS, TASKS] = ['default-notes', 'default-contacts', 'default-tasks'];
let home: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { home = temporaryHome(); app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); home.cleanup(); });
const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const answer = await dispatch(app.routes, new Request(`http://localhost${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  }));
  return (answer instanceof Response ? await answer.json() : answer) as T;
};
const add = (collection: string, data: object) => app.store.createRecords(collection, [data])[0]!;
const move = (to: string, ids: string[], more: object = {}) => call<{ records: StoredRecord[]; undo: ConvertUndo }>('POST', `/api/collections/${to}/convert`,
  { ids, move: true, mapping: { [to === CONTACTS ? 'name' : 'title']: to === CONTACTS ? 'title' : 'name' }, ...more });
const undo = (answer: { undo: ConvertUndo }) => call('POST', '/api/records/undo-convert', answer.undo);
const plan = (id: string) => call<ErasePlan>('GET', `/api/records/${id}/erase`);
const erase = async (id: string) => call<EraseResult>('POST', `/api/records/${id}/erase`, { token: (await plan(id)).token, confirm: true });
const deleted = async () => (await call<{ records: DeletedRecord[] }>('GET', '/api/deleted-records')).records.map(({ id }) => id);
const tables = (text: string) => (app.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
  .filter(({ name }) => (app.db.query(`SELECT * FROM "${name}"`).all() as object[]).some((row) => JSON.stringify(row).includes(text))).map((row) => row.name);
function files(folder: string, text: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return files(path, text);
    return readFileSync(path).includes(text) ? [path] : [];
  });
}

test('deleting a moved record for good takes the original it was moved from, its links, file and earlier text', async () => {
  const { input } = await call<{ input: { id: string; hash: string } }>('POST', '/api/data/raw',
    { collectionId: NOTES, source: 'text', name: `Original ${WORD}`, value: `Imported ${WORD} text`, prepare: true, review: false });
  const { record_id: old } = app.db.query('SELECT record_id FROM raw_reviews WHERE raw_id = ?').get(input.id) as { record_id: string };
  await call('PUT', `/api/records/${old}`, { data: { title: `First ${WORD}`, body: `Only in an earlier version: ${WORD}` } });
  await call('PUT', `/api/records/${old}`, { data: { title: 'Plain title', body: '' } });
  const other = add(NOTES, { title: 'Neighbour' });
  await call('POST', '/api/relationships', { sourceId: old, targetId: other.id, label: `about ${WORD}` });
  app.db.query('INSERT INTO mind_ideas (id, source_id, target_id, label, reason, created_at) VALUES (?, ?, ?, ?, ?, 1)').run('i', other.id, old, 'x', WORD);
  await call('POST', `/api/records/${old}/guidance/dismiss`, { keys: [`stale:${WORD}:2026-01-01`] });
  const { records: [now] } = await move(CONTACTS, [old]);
  const original = join(home.home, 'raw', input.hash);
  expect(existsSync(original)).toBe(true);

  const shown = await plan(now!.id);
  expect(shown).toMatchObject({ title: 'Plain title', versions: 1, links: 2, suggestions: 1, originals: [{ shared: false }], stays: { moved: [] } });
  expect(shown.moved).toEqual([{ title: 'Plain title', dataset: 'Notes', versions: expect.any(Number) }]);
  expect(shown.moved[0]!.versions).toBeGreaterThan(3);
  const { erased } = await erase(now!.id);
  expect(erased.records).toEqual([now!.id, old]);
  expect(tables(WORD)).toEqual([]);
  expect(files(home.home, WORD)).toEqual([]);
  expect(existsSync(original)).toBe(false);
  expect(await deleted()).toEqual([]);
  // What stays is the activity log, which names records by id only, and the neighbour.
  expect(tables(old)).toEqual(['audit_events']);
  expect(app.store.getRecord(other.id).data.title).toBe('Neighbour');
  expect(app.db.query('PRAGMA foreign_key_check').all()).toEqual([]);
});

test('after Undo, deleting the original for good takes what the move or the copy left', async () => {
  const ada = add(CONTACTS, { name: `Ada ${WORD}` });
  await undo(await move(NOTES, [ada.id]));
  await undo(await move(TASKS, [ada.id], { move: false }));
  expect((await plan(ada.id)).moved.map(({ dataset }) => dataset).sort()).toEqual(['Notes', 'Tasks']);
  // Deleted in the ordinary way first, as from the list of deleted records.
  app.store.deleteRecord(ada.id);
  await erase(ada.id);
  expect(tables(WORD)).toEqual([]);
  expect(await deleted()).toEqual([]);
});

test('a record moved more than once leaves nothing, and one moved with it keeps its own original', async () => {
  const [ada, bo] = [add(CONTACTS, { name: `Ada ${WORD}` }), add(CONTACTS, { name: 'Bo' })];
  const first = await move(NOTES, [ada.id, bo.id]);
  const second = await move(CONTACTS, [first.records[0]!.id]);
  expect((await plan(second.records[0]!.id)).moved.map(({ dataset }) => dataset)).toEqual(['Notes', 'Contacts']);
  await erase(second.records[0]!.id);
  expect(tables(WORD)).toEqual([]);
  expect(await deleted()).toEqual([bo.id]);
  expect(app.store.getRecord(first.records[1]!.id).data.title).toBe('Bo');
});

test('a record that is in use, or was brought back, is never taken along, and the plan names the one that stays', async () => {
  const ada = add(CONTACTS, { name: `Ada ${WORD}` });
  const { records: [now] } = await move(NOTES, [ada.id]);
  // Only the original goes when it is chosen from the deleted records.
  const old = await plan(ada.id);
  expect([old.moved, old.stays.moved]).toEqual([[], [{ title: `Ada ${WORD}`, dataset: 'Notes' }]]);

  // Brought back between looking and confirming: the list is no longer true.
  const before = await plan(now!.id);
  expect(before.moved).toHaveLength(1);
  const version = app.db.query('SELECT max(id) AS id FROM record_versions WHERE record_id = ?').get(ada.id) as { id: number };
  await call('POST', '/api/records/undo-delete', { items: [{ id: ada.id, version: version.id }] });
  await expect(call('POST', `/api/records/${now!.id}/erase`, { token: before.token, confirm: true })).rejects.toThrow('erase_changed');
  expect((await plan(now!.id)).moved).toEqual([]);
  // Deleted again by hand, it is a choice of its own.
  app.store.deleteRecord(ada.id);
  expect((await plan(now!.id)).moved).toEqual([]);
  await erase(now!.id);
  expect(await deleted()).toEqual([ada.id]);
  expect((await plan(ada.id)).stays.moved).toEqual([]);
  await erase(ada.id);
  expect(tables(WORD)).toEqual([]);
});

test('erasing the original alone leaves the moved record whole', async () => {
  const ada = add(CONTACTS, { name: `Ada ${WORD}` });
  const answer = await move(NOTES, [ada.id]);
  const now = answer.records[0]!;
  await erase(ada.id);
  expect(app.store.getRecord(now.id)).toEqual(now);
  await expect(undo(answer)).rejects.toThrow('history_deleted_version');
  expect(app.store.getRecord(now.id)).toEqual(now);
  expect((await plan(now.id)).moved).toEqual([]);
});

test('clearing old versions does not cut a moved record off from its original', async () => {
  const [ada, bob] = [`Ada ${WORD}`, `Bob ${WORD}`].map((name) => add(CONTACTS, { name })) as [StoredRecord, StoredRecord];
  const { records: [now, back] } = await move(NOTES, [ada.id, bob.id]);
  const { version } = (await call<{ records: DeletedRecord[] }>('GET', '/api/deleted-records')).records.find(({ id }) => id === bob.id)!;
  await call('POST', '/api/records/undo-delete', { items: [{ id: bob.id, version }] });
  app.db.query('UPDATE record_versions SET ts = ts - ?').run(100 * 86_400_000);
  for (const { id } of [now!, back!]) await call('PUT', `/api/records/${id}`, { data: { title: 'Changed since' } });
  const { token, remove } = await call<{ token: string; remove: number }>('POST', '/api/retention/preview', { category: 'versions', keep: 30 });
  expect(remove).toBeGreaterThan(0);
  await call('POST', `/api/retention/${token}/confirm`, { confirm: true });
  expect((await plan(now!.id)).moved.map(({ dataset }) => dataset)).toEqual(['Contacts']);
  // Bob's original is back, so nothing needs the old version of the moved one any more.
  const left = (id: string) => (app.db.query('SELECT count(*) AS n FROM record_versions WHERE record_id = ?').get(id) as { n: number }).n;
  expect([left(now!.id), left(back!.id)]).toEqual([2, 1]);
  expect((await plan(back!.id)).moved).toEqual([]);
  await erase(now!.id);
  expect(app.store.getRecord(bob.id)).not.toBeNull();
  await erase(back!.id);
  await erase(bob.id);
  expect(tables(WORD)).toEqual([]);
});
