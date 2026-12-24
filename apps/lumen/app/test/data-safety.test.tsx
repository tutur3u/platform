import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { openApp } from '../src/app';
import type { ConvertUndo } from '../src/data/convert';
import { RelationshipStore } from '../src/db/relationships';
import type { Collection, StoredRecord } from '../src/db/store';
import { convertWhole, guessMapping } from '../src/domain/convert-record';
import { exportData, importData } from '../src/domain/data-transfer';
import { LIMITS } from '../src/domain/fields';
import { matchingRecords, type RecordSummary } from '../src/mind/explorer';
import { dispatch } from '../src/server/router';
import { CellEditor } from '../src/ui/components/cell-editor';
import { I18nProvider } from '../src/ui/i18n';
import { CHANGED, type Column, sortRows, typedFirst } from '../src/ui/lib/explorer-query';
import { changesOf } from '../src/ui/lib/save-changes';
import { memoryKeychain, temporaryHome } from './helpers';

// Records keep what a person wrote, whatever is done with them.
let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });
const call = <T,>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const note = (title: string, body?: string) => app.store.createRecords('default-notes', [{ title, body }])[0]!;
const target = (id: string) => app.store.links.links(id).outgoing[0]?.record?.id;

test('Undo of a deletion brings back a [[link]] whose target was renamed before', async () => {
  const old = note('Old name');
  const source = note('Source', '[[Old name]]');
  app.store.updateRecord(old.id, { title: 'New name' });
  const linked = () => target(source.id);
  expect(linked()).toBe(old.id);
  const { undo } = await call<{ undo: unknown[] }>('POST', '/api/records/delete', { ids: [old.id], withUndo: true });
  await call('POST', '/api/records/undo-delete', { items: undo });
  expect(linked()).toBe(old.id);
});

test('Undo brings back links between deleted records and to one of two records with the same title', async () => {
  const old = note('Old name');
  const source = note('Source', '[[Old name]]');
  app.store.updateRecord(old.id, { title: 'New name' });
  // Now a different record has the title that the link was written with.
  note('Old name');
  for (const ids of [[source.id], [old.id, source.id], [source.id, old.id]]) {
    const { undo } = await call<{ undo: unknown[] }>('POST', '/api/records/delete', { ids, withUndo: true });
    await call('POST', '/api/records/undo-delete', { items: undo });
    expect(target(source.id)).toBe(old.id);
  }
});

test('Undo leaves a [[link]] alone that names another record by now', async () => {
  const old = note('Plan');
  const source = note('Source', '[[Plan]]');
  const { undo } = await call<{ undo: unknown[] }>('POST', '/api/records/delete', { ids: [old.id], withUndo: true });
  const other = note('Plan');
  expect(target(source.id)).toBe(other.id);
  await call('POST', '/api/records/undo-delete', { items: undo });
  expect(target(source.id)).toBe(other.id);
});

type Converted = { records: StoredRecord[]; undo: ConvertUndo };
/** What ConvertDialog sends with its own starting choices. */
const convert = (from: string, to: string, ids: string[], more: object = {}) => call<Converted>('POST', `/api/collections/${to}/convert`, {
  ids, move: true, mapping: guessMapping(app.store.getCollection(from).fields, app.store.getCollection(to).fields), ...more,
});
const live = () => app.store.listCollections().flatMap(({ id }) => app.store.listRecords(id, { limit: 1000 }).records).sort((a, b) => a.id.localeCompare(b.id));
/** Everything about the records but the time of the last write, which Undo moves on, and the order links were indexed in. */
const state = () => live().map(({ updatedAt: _, ...record }) => ({
  ...record, links: app.store.links.links(record.id).outgoing.sort((a, b) => a.field.localeCompare(b.field) || a.label.localeCompare(b.label)), incoming: app.store.links.links(record.id).incoming.map((item) => item.record.id).sort(),
  direct: new RelationshipStore(app.store.db, app.store.links).forRecord(record.id).map(({ updatedAt: _, ...item }) => item),
}));

test('moving a contact to Notes, as the dialog does it, keeps what the person wrote', async () => {
  const contact = app.store.createRecords('default-contacts', [{ name: 'An Example', email: 'an@example.com', phone: '0900000000', note: 'Met in Hue', birthday: '1990-05-04' }])[0]!;
  const event = note('Trip', 'With [[An Example]]');
  const answer = await convert('default-contacts', 'default-notes', [contact.id]);
  const [moved] = answer.records;
  expect(app.store.links.links(event.id).outgoing[0]?.record?.id ?? null).toBe(moved!.id);
  const kept = JSON.stringify(moved!.data);
  expect({ email: kept.includes('an@example.com'), phone: kept.includes('0900000000'), birthday: kept.includes('1990-05-04'), undo: 'undo' in answer })
    .toEqual({ email: true, phone: true, birthday: true, undo: true });
  expect(moved!.data.body).toBe('Met in Hue\n\nEmail: an@example.com\nPhone: 0900000000\nBirthday: 1990-05-04');
  expect(() => app.store.getRecord(contact.id)).toThrow('not_found');
});

test('a move takes every kind of link along, and Undo restores records and links exactly', async () => {
  const { store } = app;
  const links = new RelationshipStore(store.db, store.links);
  const people = store.createCollection({ name: 'People', fields: [
    { key: 'name', label: 'Name', type: 'text' }, { key: 'boss', label: 'Boss', type: 'relation', target: 'people' }, { key: 'job', label: 'Job', type: 'text' },
  ], id: 'people' });
  const jobs = store.createCollection({ name: 'Jobs', fields: [
    { key: 'title', label: 'Title', type: 'text' }, { key: 'who', label: 'Who', type: 'relation', target: people.id },
  ] });
  const [ana, bo, stays] = store.createRecords(people.id, [{ name: 'Ana' }, { name: 'Bo', job: 'Cook [[Old plan]]' }, { name: 'Cam' }]) as [StoredRecord, StoredRecord, StoredRecord];
  const plan = note('Old plan');
  store.updateRecord(bo.id, { ...bo.data, boss: `${ana.id},${stays.id}` });
  store.updateRecord(plan.id, { title: 'New plan' });
  note('Old plan');
  const written = note('About', '[[Bo]] and [[Ana]]');
  store.updateRecord(ana.id, { ...ana.data, name: 'Anna' });
  const job = store.createRecords(jobs.id, [{ title: 'Chef', who: bo.id }])[0]!;
  links.create({ sourceId: bo.id, targetId: written.id, label: 'wrote' });
  links.create({ sourceId: ana.id, targetId: bo.id, label: 'friend' });
  const before = state();

  const { records: [newAna, newBo], undo } = await convert(people.id, 'default-notes', [ana.id, bo.id]) as { records: [StoredRecord, StoredRecord]; undo: ConvertUndo };
  expect(newBo.createdAt).toBe(bo.createdAt);
  expect(store.links.links(written.id).outgoing.map((item) => item.record?.id)).toEqual([newBo.id, newAna.id]);
  expect(store.links.links(newBo.id).outgoing.find((item) => item.label === 'Old plan')?.record?.id).toBe(plan.id);
  expect(links.forRecord(newBo.id).map((item) => [item.label, item.direction, item.record.id]).sort()).toEqual([
    ['Boss', 'out', newAna.id], ['Boss', 'out', stays.id], ['Who', 'in', job.id], ['friend', 'in', newAna.id], ['wrote', 'out', written.id],
  ].sort());
  // The record that named it in a field can still be edited.
  store.updateRecord(job.id, { ...store.getRecord(job.id).data, title: 'Head chef' });
  store.updateRecord(job.id, { ...store.getRecord(job.id).data, title: 'Chef' });

  await call('POST', '/api/records/undo-convert', undo);
  expect(state()).toEqual(before);
});

test('Undo of a move refuses to throw away what was written since', async () => {
  const contact = app.store.createRecords('default-contacts', [{ name: 'An' }])[0]!;
  const { records: [moved], undo } = await convert('default-contacts', 'default-notes', [contact.id]);
  app.store.updateRecord(moved!.id, { ...moved!.data, body: 'New words' });
  await expect(call('POST', '/api/records/undo-convert', undo)).rejects.toThrow('record_changed');
  expect(app.store.getRecord(moved!.id).data.body).toBe('New words');
});

test('Undo of a move takes direct links made since back to the originals, and a copy with one stays', async () => {
  const { store } = app;
  const links = new RelationshipStore(store.db, store.links);
  const [ada, bo] = store.createRecords('default-contacts', [{ name: 'Ada' }, { name: 'Bo' }]) as [StoredRecord, StoredRecord];
  const [plan, list] = [note('Plan'), note('List')];
  links.create({ sourceId: ada.id, targetId: plan.id, label: 'wrote' });
  const names = (id: string) => links.forRecord(id).map((item) => [item.label, item.direction, item.record.id]).sort();
  const { records: [newAda, newBo], undo } = await convert('default-contacts', 'default-notes', [ada.id, bo.id]);
  links.create({ sourceId: newAda!.id, targetId: newBo!.id, label: 'friend' });
  links.create({ sourceId: list.id, targetId: newBo!.id });
  // Compacting the file may give the rows new numbers.
  store.db.query('UPDATE record_relationships SET rowid = -rowid, created_at = created_at + 10, updated_at = updated_at + 10 WHERE rowid > ?').run(undo.links!.row);
  links.relabel(links.forRecord(newAda!.id).find((item) => item.label === 'wrote')!.id, 'signed');
  // Gone again before Undo, so it does not come back.
  links.remove(links.create({ sourceId: newAda!.id, targetId: list.id, label: 'mistake' }).relationship.id);
  await call('POST', '/api/records/undo-convert', undo);
  expect(names(ada.id)).toEqual([['friend', 'out', bo.id], ['signed', 'out', plan.id], ['wrote', 'out', plan.id]]);
  expect(names(bo.id)).toEqual([['', 'in', list.id], ['friend', 'in', ada.id]]);

  const copy = await convert('default-contacts', 'default-notes', [ada.id], { move: false });
  links.create({ sourceId: copy.records[0]!.id, targetId: list.id, label: 'kept' });
  await expect(call('POST', '/api/records/undo-convert', copy.undo)).rejects.toThrow('record_changed');
  expect(names(copy.records[0]!.id)).toEqual([['kept', 'out', list.id]]);
  await expect(call('POST', '/api/records/undo-convert', { ...copy.undo, links: { row: 'x', at: 1 } })).rejects.toThrow('invalid_request');
});

test('a link chosen in a relation field since the move goes back to the original, and a copy with one stays', async () => {
  const { store } = app;
  const links = new RelationshipStore(store.db, store.links);
  const jobs = store.createCollection({ name: 'Jobs', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'who', label: 'Who', type: 'relation', target: 'default-notes' }] });
  const [ada, bo] = store.createRecords('default-contacts', [{ name: 'Ada' }, { name: 'Bo' }]) as [StoredRecord, StoredRecord];
  const { records: [newAda, newBo], undo } = await convert('default-contacts', 'default-notes', [ada.id, bo.id]);
  const chef = store.createRecords(jobs.id, [{ title: 'Chef', who: `${newAda!.id},${newBo!.id}` }])[0]!;
  await call('POST', '/api/records/undo-convert', undo);
  expect(links.forRecord(chef.id).map((item) => [item.label, item.direction, item.record.id]).sort()).toEqual([['Who', 'out', ada.id], ['Who', 'out', bo.id]].sort());
  expect(store.updateRecord(chef.id, { ...store.getRecord(chef.id).data, title: 'Head chef' }).data.title).toBe('Head chef');

  const copy = await convert('default-contacts', 'default-notes', [ada.id], { move: false });
  const cook = store.createRecords(jobs.id, [{ title: 'Cook', who: copy.records[0]!.id }])[0]!;
  await expect(call('POST', '/api/records/undo-convert', copy.undo)).rejects.toThrow('record_changed');
  expect(target(cook.id)).toBe(copy.records[0]!.id);
});

test('a direct link to a deleted record moves along, and shows when that one comes back', async () => {
  const { store } = app;
  const links = new RelationshipStore(store.db, store.links);
  const fields = [{ key: 'title', label: 'Title', type: 'text' as const }, { key: 'who', label: 'Who', type: 'relation' as const, target: 'default-contacts' }];
  const jobs = store.createCollection({ name: 'Jobs', fields });
  const [ada, bo] = store.createRecords('default-contacts', [{ name: 'Ada' }, { name: 'Bo' }]) as [StoredRecord, StoredRecord];
  const chef = store.createRecords(jobs.id, [{ title: 'Chef', who: `${ada.id},${bo.id}` }])[0]!;
  links.create({ sourceId: ada.id, targetId: chef.id, label: 'hired' });
  links.create({ sourceId: chef.id, targetId: bo.id, label: 'fired' });
  const gone = await call<{ undo: unknown[] }>('POST', '/api/records/delete', { ids: [ada.id], withUndo: true });
  // One that is deleted for good comes back nowhere.
  store.deleteRecord(bo.id);
  const { token } = await call<{ token: string }>('GET', `/api/records/${bo.id}/erase`);
  await call('POST', `/api/records/${bo.id}/erase`, { token, confirm: true });
  // Notes have no field for "Who", so that one becomes a direct link too.
  const { records: [moved], undo } = await convert(jobs.id, 'default-notes', [chef.id]);
  const names = (id: string) => links.forRecord(id).map((item) => [item.label, item.direction, item.record.id]).sort();
  expect(names(moved!.id)).toEqual([]);
  await call('POST', '/api/records/undo-delete', { items: gone.undo });
  expect(names(moved!.id)).toEqual([['Who', 'out', ada.id], ['hired', 'in', ada.id]]);
  expect(store.db.query('SELECT count(*) AS n FROM record_relationships WHERE source_id = ?1 OR target_id = ?1').get(bo.id)).toEqual({ n: 0 });
  await call('POST', '/api/records/undo-convert', undo);
  expect(names(chef.id)).toEqual([['hired', 'in', ada.id]]);
  // Only a conversion may do this: a link made by hand still needs both records.
  store.deleteRecord(ada.id);
  expect(() => links.create({ sourceId: chef.id, targetId: ada.id, label: 'by hand' })).toThrow('not_found');
});

test('a conversion that fails changes nothing', async () => {
  const [good, bad] = app.store.createRecords('default-notes', [{ title: 'Good' }, { title: 'Bad' }]) as [StoredRecord, StoredRecord];
  const before = state();
  // An event needs days, and a record of another collection cannot be part of this.
  await expect(convert('default-notes', 'default-events', [good.id, bad.id])).rejects.toThrow('invalid_record');
  const task = app.store.createRecords('default-tasks', [{ title: 'Task' }])[0]!;
  await expect(convert('default-notes', 'default-contacts', [good.id, task.id])).rejects.toThrow('invalid_request');
  await expect(convert('default-notes', 'default-contacts', [good.id, 'gone'])).rejects.toThrow('not_found');
  app.store.deleteRecord(task.id);
  expect(state()).toEqual(before);
});

test('a copy leaves the originals and their links alone, and Undo takes the copies away', async () => {
  const contact = app.store.createRecords('default-contacts', [{ name: 'An', email: 'an@example.com' }])[0]!;
  note('Trip', '[[An]]');
  const before = state();
  const { records, undo } = await convert('default-contacts', 'default-notes', [contact.id], { move: false });
  expect(records[0]!.data.body).toBe('Email: an@example.com');
  expect(state().filter((item) => item.id !== records[0]!.id)).toEqual(before);
  await call('POST', '/api/records/undo-convert', undo);
  expect(state()).toEqual(before);
});

test('a record whose link names a deleted record can be moved, and the link is there when that one comes back', async () => {
  const { store } = app;
  const fields = [{ key: 'title', label: 'Title', type: 'text' as const }, { key: 'who', label: 'Who', type: 'relation' as const, target: 'default-contacts' }];
  const [jobs, offers, plain] = ['Jobs', 'Offers', 'Plain'].map((name) => store.createCollection({ name, fields: name === 'Plain' ? [fields[0]!] : fields })) as [Collection, Collection, Collection];
  const [ada, bo] = store.createRecords('default-contacts', [{ name: 'Ada' }, { name: 'Bo' }]) as [StoredRecord, StoredRecord];
  const [chef, cook] = store.createRecords(jobs.id, [{ title: 'Chef', who: `${ada.id},${bo.id}` }, { title: 'Cook', who: ada.id }]) as [StoredRecord, StoredRecord];
  const gone = await call<{ undo: unknown[] }>('POST', '/api/records/delete', { ids: [ada.id], withUndo: true });
  const { records } = await convert(jobs.id, offers.id, [chef.id, cook.id]);
  expect(records.map((record) => store.links.links(record.id).outgoing.map((item) => item.record?.id))).toEqual([[bo.id], []]);
  expect(store.updateRecord(records[0]!.id, { ...records[0]!.data, title: 'Head chef' }).data.title).toBe('Head chef');
  await call('POST', '/api/records/undo-delete', { items: gone.undo });
  expect(records.map((record) => store.links.links(record.id).outgoing.map((item) => item.record?.id).sort())).toEqual([[ada.id, bo.id].sort(), [ada.id]]);
  // A place without a field for the link takes the record too, and a new record still cannot name a missing one.
  store.deleteRecord(ada.id);
  expect((await convert(offers.id, plain.id, [records[1]!.id])).records[0]!.data.title).toBe('Cook');
  expect(() => store.createRecords(offers.id, [{ title: 'New', who: ada.id }])).toThrow('invalid_record');
});

test('values that a field takes only in part, or that have no long text to go to, are kept', () => {
  const text = (key: string, type: 'text' | 'longtext' = 'text') => ({ key, label: key, type });
  const from = [text('name'), text('phone'), text('body', 'longtext'), { key: 'level', label: 'Level', type: 'choice' as const, options: ['high'] }];
  const source = { name: 'x', phone: '0900', body: 'y'.repeat(3_000), level: 'high', older: 'from a removed field' };
  const narrow = convertWhole(source, from, [text('name'), { key: 'phone', label: 'Phone', type: 'number' }, text('body')], { name: 'name', phone: 'phone', body: 'body' });
  expect(narrow.extra).toEqual({ phone_2: '0900', body_2: source.body, level: 'high', older: 'from a removed field' });
  const full = convertWhole({ ...source, body: 'y'.repeat(20_000) }, from, [text('name'), text('body', 'longtext')], { name: 'name', body: 'body' });
  expect(full.data.body).toBe('y'.repeat(20_000));
  expect(full.extra).toMatchObject({ phone: '0900', level: 'high' });
});

/** The cell of a record as it looks once someone edits it. */
function editing(record: StoredRecord, key: string) {
  const original = { document: globalThis.document, language: Object.getOwnPropertyDescriptor(navigator, 'language') };
  Object.defineProperty(navigator, 'language', { value: 'en', configurable: true });
  globalThis.document = { documentElement: {} } as Document;
  try {
    const collection = app.store.getCollection(record.collectionId) as Collection;
    let opened = false;
    // Called as a function so that the key can be pressed while rendering.
    const Cell = () => {
      const cell = CellEditor({ collection, record, field: collection.fields.find((field) => field.key === key)!, primary: false, onOpen: () => {}, onSave: async () => true });
      if (!opened) { opened = true; (cell.props as { onKeyDown: (event: object) => void }).onKeyDown({ key: 'Enter', preventDefault: () => {} }); }
      return cell;
    };
    return renderToStaticMarkup(<I18nProvider><Cell /></I18nProvider>);
  } finally {
    globalThis.document = original.document;
    if (original.language) Object.defineProperty(navigator, 'language', original.language); else Reflect.deleteProperty(navigator, 'language');
  }
}

test('a number that a field reads differently is kept: 1 is yes, and a long one keeps every digit', () => {
  const to = [{ key: 'done', label: 'Done', type: 'boolean' as const }, { key: 'note', label: 'Note', type: 'longtext' as const }];
  const read = (value: number) => convertWhole({ level: value }, [{ key: 'level', label: 'Level', type: 'number' }], to, { done: 'level' });
  expect(read(1)).toMatchObject({ data: { done: true, note: null }, written: [], hidden: [] });
  expect(read(0)).toMatchObject({ data: { done: false, note: null }, written: [], hidden: [] });
  // Neither yes nor no, so the number itself stays readable.
  expect(read(2)).toMatchObject({ data: { done: false, note: 'Level: 2' }, written: ['level'] });
  const long = convertWhole({ code: '12345678901234567890' }, [{ key: 'code', label: 'Code', type: 'text' }],
    [{ key: 'code', label: 'Code', type: 'number' }, to[1]!], { code: 'code' });
  expect(long).toMatchObject({ data: { note: 'Code: 12345678901234567890' }, written: ['code'], hidden: [] });
});

test('a relation mapped to the long text leaves the values written there alone, in any order of the fields', () => {
  const met = { key: 'met', label: 'Met', type: 'date' as const };
  const who = { key: 'who', label: 'Who', type: 'relation' as const, target: 'default-contacts' };
  const to = [{ key: 'title', label: 'Title', type: 'text' as const }, { key: 'body', label: 'Body', type: 'longtext' as const }];
  const id = crypto.randomUUID();
  for (const from of [[met, who], [who, met]]) {
    const result = convertWhole({ met: '2026-12-01', who: id }, from, to, { title: null, body: 'who' });
    expect(result).toMatchObject({ data: { title: null, body: 'Met: 2026-12-01' }, written: ['met'], hidden: [], extra: {} });
    expect(result.links).toEqual([{ field: who, ids: [id] }]);
  }
});

test('a table cell with long text is edited in a field that holds several lines', () => {
  const html = editing(note('List', '- one\n- two'), 'body');
  expect(html).toContain('aria-label="Body"');
  // A browser takes every line break out of the value of <input type="text">.
  expect(html).toContain('<textarea');
  expect(html).toContain('- one\n- two');
  const tagged = app.store.createRecords('default-notes', [{ title: 'Tags', tags: 'one' }, { title: 'Lines', tags: 'one\ntwo' }]);
  expect(tagged.map((record) => editing(record, 'tags').includes('<textarea'))).toEqual([false, true]);
});

test('two windows that change different fields of a task from the same copy keep both changes', async () => {
  const task = app.store.createRecords('default-tasks', [{ title: 'Pay rent' }])[0]!;
  // Table cells, task moves, Notes, the calendar and AI rewrites all send this: what differs from the copy they read.
  const put = (after: object) => call<StoredRecord>('PUT', `/api/records/${task.id}`, changesOf(task.data, { ...task.data, ...after })).catch(() => undefined);
  await put({ details: 'Written in the first window' });
  await put({ priority: 'high' });
  expect(app.store.getRecord(task.id).data).toMatchObject({ details: 'Written in the first window', priority: 'high' });
  await put({ status: 'done', done: true });
  expect(app.store.getRecord(task.id).data).toMatchObject({ details: 'Written in the first window', priority: 'high', status: 'done', done: true });
});

test('a change to a field that got another value since is refused, and the same value again is not', async () => {
  const one = note('Plan', 'First');
  const put = (body: object) => call<StoredRecord>('PUT', `/api/records/${one.id}`, body);
  await put({ changes: { body: 'Second' }, base: { body: 'First' } });
  await expect(put({ changes: { body: 'Third', tags: 'x' }, base: { body: 'First', tags: null } })).rejects.toThrow('record_changed');
  expect(app.store.getRecord(one.id).data).toEqual({ title: 'Plan', body: 'Second', tags: null });
  await put({ changes: { body: 'Second' }, base: { body: 'First' } });
  // Without the earlier value nobody can tell what would be overwritten.
  for (const body of [{ changes: { body: 'Third' } }, { changes: { body: 'Third' }, base: {} }, { changes: ['x'], base: {} }, { changes: null, base: {} }]) {
    await expect(put(body)).rejects.toThrow('invalid_request');
  }
  await expect(put({ changes: { title: '' }, base: { title: 'Plan' } })).rejects.toThrow('invalid_record');
  // A key that is no field of the collection never gets in.
  expect((await put({ changes: { other: 'x' }, base: { other: null } })).data).toEqual({ title: 'Plan', body: 'Second', tags: null });
});

test('an export can always be imported, also after fields were replaced over time', () => {
  const field = (n: number) => ({ key: `f${n}`, label: `Field ${n}`, type: 'text' as const });
  const name = { key: 'name', label: 'Name', type: 'text' as const };
  const old = Array.from({ length: 20 }, (_, n) => field(n));
  const next = Array.from({ length: 20 }, (_, n) => field(n + 20));
  const set = app.store.createCollection({ name: 'Survey', fields: [name, ...old] });
  const row = app.store.createRecords(set.id, [{ name: 'One', ...Object.fromEntries(old.map(({ key }) => [key, 'a'])) }])[0]!;
  app.store.updateFields(set.id, [name, ...next]);
  app.store.updateRecord(row.id, { name: 'One', ...Object.fromEntries(next.map(({ key }) => [key, 'b'])) });
  const { content } = exportData(app.store);
  expect(() => importData(app.store, content, 'add')).not.toThrow();
  const copy = app.store.listCollections().find((item) => item.name === 'Survey (imported)')!;
  expect(app.store.listRecords(copy.id).records[0]!.data).toEqual(app.store.getRecord(row.id).data);
  // The size of a record stays limited, whatever number of values it has.
  const large = JSON.parse(content);
  large.collections.find((item: { name: string }) => item.name === 'Survey').records[0] = Object.fromEntries(Array.from({ length: 4 }, (_, n) => [`f${n}`, 'x'.repeat(LIMITS.longtext)]));
  expect(() => importData(app.store, JSON.stringify(large))).toThrow('invalid_import');
});

test('the log counts the parts of a file that were not read, and does not repeat their names', async () => {
  const document = { ...JSON.parse(exportData(app.store).content), 'Diary of Ada': ['x'], 'Letters to Bo': ['x'] };
  const answer = await call<{ unread: string[] }>('POST', '/api/data/import', { content: JSON.stringify(document) });
  expect(answer.unread).toEqual(['Diary of Ada', 'Letters to Bo']);
  const { entries } = app.logger.list({ source: 'import' });
  expect(entries.find((entry) => entry.event === 'data_import')?.data).toMatchObject({ unread: 2 });
  expect(JSON.stringify(entries)).not.toContain('Ada');
});

test('an export and import keep the day a record was made', () => {
  const made = note('Old note');
  app.store.db.query('UPDATE records SET created_at = 1000, updated_at = 2000 WHERE id = ?').run(made.id);
  const { content } = exportData(app.store);
  importData(app.store, content, 'add');
  const copies = () => app.store.listRecords('default-notes').records.filter(({ id }) => id !== made.id).map((record) => record.createdAt).sort((a, b) => a - b);
  expect(copies()).toEqual([1000]);
  // Exports made before this do not say when, and still work. So do ones edited by hand, whose days no longer fit.
  const old = JSON.parse(content);
  for (const item of old.collections) delete item.createdAt;
  importData(app.store, JSON.stringify(old), 'add');
  for (const createdAt of [[], ['1000'], [-1], [Number.MAX_SAFE_INTEGER], 'x']) {
    for (const item of old.collections) if (item.records.length) item.createdAt = createdAt;
    importData(app.store, JSON.stringify(old), 'add');
  }
  const [first, ...others] = copies();
  expect(first).toBe(1000);
  expect(others).toHaveLength(6);
  for (const at of others) expect(at).toBeGreaterThan(1_700_000_000_000);
});

test('a long connected file keeps updating its record, and tags typed on the record stay', async () => {
  const path = join(files.home, 'long.md');
  mkdirSync(files.home, { recursive: true });
  const text = (word: string) => `${word} ${'x'.repeat(19_999 - word.length - 1)} tail that is cut`;
  const write = (word: string, at: number) => { writeFileSync(path, text(word)); utimesSync(path, at, at); };
  const record = () => app.store.listRecords('mind-library').records[0]!;
  const start = () => String(record().data.text).slice(0, 6);
  write('first', 1_700_000_000);
  await call('POST', '/api/mind/sources', { paths: [files.home] });
  await app.mind.run(true);
  expect(start()).toBe('first ');
  app.store.updateRecord(record().id, { ...record().data, topics: 'my own tag' });
  write('second', 1_700_000_100);
  await app.mind.run(true);
  const topics = record().data.topics;
  write('third', 1_700_000_200);
  await app.mind.run(true);
  expect({ text: start(), topics }).toEqual({ text: 'third ', topics: 'my own tag' });
  // A file that an earlier version stopped following is followed again.
  const kept = new Bun.CryptoHasher('sha256').update(`${record().data.text} `).digest('hex');
  expect(app.store.db.query('UPDATE mind_files SET text_hash = ?').run(kept).changes).toBe(1);
  write('fourth', 1_700_000_300);
  await app.mind.run(true);
  expect(start()).toBe('fourth');
  // Text the person changed is still theirs.
  app.store.updateRecord(record().id, { ...record().data, text: 'My words' });
  write('fifth', 1_700_000_400);
  await app.mind.run(true);
  expect(record().data.text).toBe('My words');
});

test('Vietnamese text is found and linked whatever form its accents and capitals have', () => {
  const place = note('Đà Nẵng'.normalize('NFD'));
  const trip = note('Trip', `[[${'Đà Nẵng'.normalize('NFC')}]]`);
  expect({
    link: target(trip.id),
    search: app.store.listRecords('default-notes', { search: 'Đà Nẵng'.normalize('NFC') }).records.some(({ id }) => id === place.id),
    capitals: app.store.listRecords('default-notes', { search: 'đà nẵng'.normalize('NFD') }).records.some(({ id }) => id === place.id),
  }).toEqual({ link: place.id, search: true, capitals: true });
});

test('capitals alone, waiting links, link pickers and the search over everything follow the same rule', () => {
  const waiting = note('Plan', '[[ĐÀ NẴNG]] and [[Đà Lạt]]');
  expect(target(waiting.id)).toBeUndefined();
  const place = note('Đà Nẵng'.normalize('NFD'));
  // Only the link with this name takes the new record.
  expect(app.store.links.links(waiting.id).outgoing.map(({ record }) => record?.id)).toEqual([place.id, undefined]);
  const longer = note('Ở Đà Nẵng 100%');
  expect(app.store.links.titles('đà nẵng').map(({ id }) => id)).toEqual([place.id, longer.id]);
  expect(app.store.links.titles('đà nẵng', undefined, 1).map(({ id }) => id)).toEqual([place.id]);
  expect(app.store.links.titles('NẴNG 100%').map(({ id }) => id)).toEqual([longer.id]);
  expect([...matchingRecords(app.store, 'ĐÀ NẴNG').keys()].sort()).toEqual([place.id, longer.id, waiting.id].sort());
  const page = app.store.listRecords('default-notes', { search: 'đà nẵng', limit: 1, offset: 1 });
  expect([page.total, page.records.length]).toEqual([3, 1]);
  // Links and link pickers need the exact name, accents included.
  const able = note('Đa Năng');
  expect(app.store.links.titles('đà nẵng').map(({ id }) => id)).not.toContain(able.id);
  expect(target(note('Other', '[[đa năng]]').id)).toBe(able.id);
});

test('a search in plain letters still takes % and _ as they are written', () => {
  const half = note('50% off');
  note('50 euros off');
  expect(app.store.listRecords('default-notes', { search: '50% OFF' }).records.map(({ id }) => id)).toEqual([half.id]);
  expect(app.store.links.titles('0%').map(({ id }) => id)).toEqual([half.id]);
  expect(app.store.links.titles('_')).toEqual([]);
});

test('a search ignores accents and puts records with the accents as typed first, on every page', async () => {
  const exact = note('Đà Nẵng'.normalize('NFD'));
  const plain = note('Da Nang');
  const other = note('Đa Năng');
  note('Hà Nội');
  const search = (words: string, options = {}) => {
    const { records, total } = app.store.listRecords('default-notes', { search: words, ...options });
    return [total, ...records.map(({ data }) => String(data.title).normalize('NFC'))];
  };
  // The oldest is the only exact one. By day alone it would come last, on page 3.
  expect(search('đà nẵng')).toEqual([3, 'Đà Nẵng', 'Đa Năng', 'Da Nang']);
  expect([0, 1, 2].map((offset) => search('ĐÀ NẴNG', { limit: 1, offset })[1])).toEqual(['Đà Nẵng', 'Đa Năng', 'Da Nang']);
  expect(search('da nang')).toEqual([3, 'Da Nang', 'Đa Năng', 'Đà Nẵng']);
  // Without a search, the newest still comes first.
  expect(app.store.listRecords('default-notes').records[0]!.data.title).toBe('Hà Nội');
  const sent = await call<{ ids: string[]; exact: string[] }>('GET', `/api/explorer/matches?${new URLSearchParams({ q: 'đà nẵng' })}`);
  expect([sent.ids.toSorted(), sent.exact]).toEqual([[exact.id, plain.id, other.id].toSorted(), [exact.id]]);
});

test('Explorer keeps that order unless a column is chosen to sort by', () => {
  const row = (id: string, title: string, updatedAt: number, text?: string): RecordSummary => ({ id, collectionId: 'default-notes', title, createdAt: updatedAt, updatedAt, ...(text ? { text } : {}) });
  const rows = [row('new', 'Đa Năng', 3), row('deep', 'Trip', 2), row('old', 'Đà Nẵng'.normalize('NFD'), 1)];
  const changed: Column<RecordSummary>[] = [{ key: CHANGED, label: 'Changed', kind: 'date', read: ({ updatedAt }) => updatedAt }];
  const order = (sort?: string) => sortRows(typedFirst(rows, 'đà nẵng', ['deep']), changed, sort, 'en').map(({ id }) => id);
  expect(order()).toEqual(['deep', 'old', 'new']);
  expect(order(`-${CHANGED}`)).toEqual(['new', 'deep', 'old']);
});
