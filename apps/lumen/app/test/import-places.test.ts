import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { RelationshipStore } from '../src/db/relationships';
import type { Store } from '../src/db/store';
import { exportData, importData, previewImport } from '../src/domain/data-transfer';
import type { Field, RecordData } from '../src/domain/fields';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { counted } from '../src/ui/lib/counted';
import { memoryKeychain, temporaryHome } from './helpers';

// A full export goes back into the collections it came from, and never over what is there.
const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()?.(); });
function open() {
  const temp = temporaryHome();
  const app = openApp(temp.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  cleanups.push(() => { app.close(); temp.cleanup(); });
  return app.store;
}

const title: Field = { key: 'title', label: 'Title', type: 'text' };
const add = (store: Store, id: string, data: RecordData) => store.createRecords(id, [data])[0]!;
const rows = (store: Store, id: string) => store.listRecords(id).records.reverse().map(({ data }) => data);
const named = (store: Store, name: string) => store.listCollections().filter((item) => item.name === name);
const names = (store: Store) => store.listCollections().map(({ name }) => name);
const find = (store: Store, id: string, text: string) => store.listRecords(id).records.filter(({ data }) => (data.title ?? data.name) === text);
const linked = (store: Store, id: string) => store.links.links(id).outgoing.map((item) => item.record?.id);
const all = (store: Store) => store.listCollections().map((item) => ({ ...item, rows: store.listRecords(item.id).records }));
/** An export with its built-in collections changed. */
const changed = (store: Store, change: (item: { id: string; name: string; fields: Field[]; records: RecordData[] }) => void) => {
  const document = JSON.parse(exportData(store).content);
  document.collections.forEach(change);
  return JSON.stringify(document);
};

/** Records of every kind of link: a field, a direct link and a [[title]]. */
function full() {
  const store = open();
  const task = add(store, 'default-tasks', { title: 'Order seeds', priority: 'high', status: 'todo' });
  const ada = add(store, 'default-contacts', { name: 'Ada', email: 'ada@example.test' });
  const plan = add(store, 'default-notes', { title: 'Plan', body: 'Ask [[Ada]] and see [[Order seeds]]' });
  const event = add(store, 'default-events', { title: 'Sowing', start_date: '2026-03-01', end_date: '2026-03-01', tasks: task.id });
  const club = store.createCollection({ name: 'Garden club', fields: [title, { key: 'lead', label: 'Lead', type: 'relation', target: 'default-contacts' }] });
  add(store, club.id, { title: 'Spring', lead: ada.id });
  new RelationshipStore(store.db, store.links).create({ sourceId: plan.id, targetId: event.id, label: 'about' });
  return { store, club, content: exportData(store).content };
}

function expectLinked(store: Store, clubs = 1) {
  const [task, ada, plan, event] = [['default-tasks', 'Order seeds'], ['default-contacts', 'Ada'], ['default-notes', 'Plan'], ['default-events', 'Sowing']]
    .map(([id, text]) => find(store, id!, text!).at(0)!);
  expect(event!.data.tasks).toBe(task!.id);
  expect(linked(store, plan!.id)).toEqual(expect.arrayContaining([ada!.id, task!.id]));
  const club = store.listCollections().filter(({ name }) => name.startsWith('Garden club'));
  expect(club).toHaveLength(clubs);
  expect(club[0]!.fields[1]!.target).toBe('default-contacts');
  expect(new RelationshipStore(store.db, store.links).edges()).toContainEqual(expect.objectContaining({ source: plan!.id, target: event!.id, label: 'about' }));
}

test('an empty project gets the records in its own collections, with every link', () => {
  const { content } = full();
  const store = open();
  expect(previewImport(store, content).collections.map(({ name, into, records, same }) => [name, into, records, same])).toEqual([
    ['Notes', 'default-notes', 1, 0], ['Tasks', 'default-tasks', 1, 0], ['Contacts', 'default-contacts', 1, 0],
    ['Events', 'default-events', 1, 0], ['Transactions', 'default-transactions', 0, 0], ['Garden club', undefined, 1, 0],
  ]);
  expect(importData(store, content)).toEqual({ collections: 5, records: 5, same: 0 });
  expect(store.listCollections().map(({ name }) => name)).toEqual(['Notes', 'Tasks', 'Contacts', 'Events', 'Transactions', 'Garden club']);
  expectLinked(store);
  const club = named(store, 'Garden club')[0]!;
  expect(find(store, club.id, 'Spring')[0]!.data.lead).toBe(find(store, 'default-contacts', 'Ada')[0]!.id);
});

test('a project with records keeps every one of them, and links go to the records of the file', () => {
  const { content } = full();
  const store = open();
  // The same titles with other contents are other records.
  const ada = add(store, 'default-contacts', { name: 'Ada', email: 'other@example.test' });
  const mine = add(store, 'default-notes', { title: 'Mine', body: 'Call [[Ada]]' });
  const task = add(store, 'default-tasks', { title: 'Order seeds', priority: 'low' });
  const before = [ada, mine, task].map(({ id }) => store.getRecord(id));
  expect(importData(store, content)).toEqual({ collections: 5, records: 5, same: 0 });
  expect([ada, mine, task].map(({ id }) => store.getRecord(id))).toEqual(before);
  expect(linked(store, mine.id)).toEqual([ada.id]);
  const plan = find(store, 'default-notes', 'Plan')[0]!;
  const theirs = find(store, 'default-contacts', 'Ada').find(({ id }) => id !== ada.id)!;
  const seeds = find(store, 'default-tasks', 'Order seeds').find(({ id }) => id !== task.id)!;
  expect(linked(store, plan.id).sort()).toEqual([theirs.id, seeds.id, ...linked(store, plan.id).filter((id) => id !== theirs.id && id !== seeds.id)].sort());
  expect(linked(store, plan.id)).not.toContain(ada.id);
  expect(linked(store, plan.id)).not.toContain(task.id);
  expect(find(store, 'default-events', 'Sowing')[0]!.data.tasks).toBe(seeds.id);
});

test('the same file twice stops, and then leaves out or adds what looks the same', () => {
  const { content } = full();
  const store = open();
  importData(store, content);
  const before = all(store);
  expect(() => importData(store, content)).toThrow('import_same');
  expect(all(store)).toEqual(before);
  const preview = previewImport(store, content);
  expect(preview.collections.map(({ records, same }) => records - same)).toEqual([0, 0, 0, 0, 0, 0]);
  expect(preview.again!.map(({ into, same }) => [into, same]).at(-1)).toEqual([undefined, 0]);
  expect(all(store)).toEqual(before);

  expect(importData(store, content, 'skip')).toEqual({ collections: 0, records: 0, same: 5 });
  expect(all(store)).toEqual(before);
  expectLinked(store);

  expect(importData(store, content, 'add')).toEqual({ collections: 5, records: 5, same: 0 });
  expect(find(store, 'default-notes', 'Plan')).toHaveLength(2);
  expect(names(store).slice(5)).toEqual(['Garden club', 'Garden club (imported)']);
  for (const item of before) expect(store.listRecords(item.id).records).toEqual(expect.arrayContaining(item.rows));
  // Each copy of the event has its own copy of the task.
  expect(new Set(find(store, 'default-events', 'Sowing').map(({ data }) => data.tasks)).size).toBe(2);
});

test('only new and edited records of a later export are added, and they link to the ones already here', () => {
  const { store: source, content } = full();
  const store = open();
  importData(store, content);
  const task = find(source, 'default-tasks', 'Order seeds')[0]!;
  add(source, 'default-events', { title: 'Second sowing', start_date: '2026-04-01', end_date: '2026-04-01', tasks: task.id });
  add(source, 'default-notes', { title: 'Later', body: '[[Ada]]' });
  expect(importData(store, exportData(source).content, 'skip')).toEqual({ collections: 2, records: 2, same: 5 });
  expect(find(store, 'default-events', 'Second sowing')[0]!.data.tasks).toBe(find(store, 'default-tasks', 'Order seeds')[0]!.id);
  expect(linked(store, find(store, 'default-notes', 'Later')[0]!.id)).toEqual([find(store, 'default-contacts', 'Ada')[0]!.id]);
  expectLinked(store);
});

test('equal records in one file all arrive, and one here stands for one of them', () => {
  const source = open();
  for (let n = 0; n < 3; n += 1) add(source, 'default-notes', { title: 'Tea', body: '' });
  const { content } = exportData(source);
  const store = open();
  add(store, 'default-notes', { title: 'Tea ' });
  expect(previewImport(store, content).collections[0]).toMatchObject({ records: 3, same: 1 });
  expect(importData(store, content, 'skip').records).toBe(2);
  expect(rows(store, 'default-notes')).toHaveLength(3);
});

test('missing fields and choices are added, and nothing here loses its own', () => {
  const source = open();
  add(source, 'default-tasks', { title: 'Weed', priority: 'low' });
  const content = changed(source, (item) => {
    if (item.id !== 'default-tasks') return;
    item.fields.push({ key: 'effort', label: 'Effort', type: 'number' });
    item.fields.find(({ key }) => key === 'priority')!.options = ['urgent', 'low'];
    item.fields.find(({ key }) => key === 'title')!.label = 'Other label';
    Object.assign(item.records[0]!, { effort: 3, priority: 'urgent' });
  });
  const store = open();
  const kept = add(store, 'default-tasks', { title: 'Dig', priority: 'medium' });
  const before = store.getCollection('default-tasks').fields;
  expect(previewImport(store, content).collections[1]).toMatchObject({ into: 'default-tasks', added: [{ key: 'effort' }] });
  expect(store.getCollection('default-tasks').fields).toEqual(before);
  importData(store, content);
  const after = store.getCollection('default-tasks').fields;
  expect(after).toEqual([...before.map((field) => field.key === 'priority' ? { ...field, options: ['low', 'medium', 'high', 'urgent'] } : field), { key: 'effort', label: 'Effort', type: 'number' }]);
  expect(find(store, 'default-tasks', 'Weed')[0]!.data).toMatchObject({ effort: 3, priority: 'urgent' });
  expect(store.getRecord(kept.id)).toEqual(kept);
});

test('a field of another type keeps the collection apart, says so first, and links follow it there', () => {
  const { store: source } = full();
  const content = changed(source, (item) => {
    if (item.id !== 'default-tasks') return;
    item.fields = item.fields.map((field) => field.key === 'priority' ? { key: 'priority', label: 'Priority', type: 'number' } : field);
    item.records[0]!.priority = 2;
  });
  const store = open();
  const lines = previewImport(store, content).collections;
  expect(lines[1]).toMatchObject({ name: 'Tasks (imported)', because: { from: 'default-tasks', field: { key: 'priority', type: 'choice' } } });
  expect(lines[1]!.into).toBeUndefined();
  // Its events link to those tasks, which the Events here cannot.
  expect(lines[3]).toMatchObject({ name: 'Events (imported)', because: { from: 'default-events', field: { key: 'tasks' } } });
  expect(lines[0]!.into).toBe('default-notes');
  const before = store.getCollection('default-tasks');
  importData(store, content);
  expect(store.getCollection('default-tasks')).toEqual(before);
  const [tasks, events] = [named(store, 'Tasks (imported)')[0]!, named(store, 'Events (imported)')[0]!];
  expect(events.fields.find(({ key }) => key === 'tasks')!.target).toBe(tasks.id);
  const task = store.listRecords(tasks.id).records[0]!;
  expect(task.data.priority).toBe(2);
  expect(store.listRecords(events.id).records[0]!.data.tasks).toBe(task.id);
  expect(linked(store, find(store, 'default-notes', 'Plan')[0]!.id)).toContain(task.id);
  // The copies are recognised the second time, too.
  expect(previewImport(store, content).collections.every(({ records, same }) => records === same)).toBe(true);
  expect(importData(store, content, 'skip').records).toBe(0);
});

test('an empty collection that would only repeat one here is not made, and one of the person is', () => {
  const source = open();
  add(source, 'default-tasks', { title: 'Weed' });
  source.createCollection({ name: 'Ideas', fields: [title] });
  const content = changed(source, (item) => {
    if (item.id === 'default-tasks') item.fields = item.fields.map((field) => field.key === 'priority' ? { key: 'priority', label: 'Priority', type: 'number' } : field);
    // An empty collection whose fields differ brings nothing either.
    if (item.id === 'default-contacts') item.fields = item.fields.map((field) => field.key === 'email' ? { key: 'email', label: 'Email', type: 'number' } : field);
  });
  const store = open();
  const contacts = store.getCollection('default-contacts');
  // Events can not link to the tasks that stay apart, but there are none.
  expect(previewImport(store, content).collections.map(({ name }) => name)).toEqual(['Notes', 'Tasks (imported)', 'Transactions', 'Ideas']);
  expect(importData(store, content)).toEqual({ collections: 2, records: 1, same: 0 });
  expect(names(store).slice(5)).toEqual(['Tasks (imported)', 'Ideas']);
  expect(store.getCollection('default-contacts')).toEqual(contacts);
  // Adding everything again makes no second empty one.
  importData(store, content, 'add');
  expect(names(store).slice(5)).toEqual(['Tasks (imported)', 'Ideas', 'Tasks (imported 2)']);
});

test('a collection that only shares its name with one here comes in without a question', () => {
  const source = open();
  add(source, source.createCollection({ name: 'Trips', fields: [title] }).id, { title: 'Harbour' });
  const store = open();
  store.createCollection({ name: 'Trips', fields: [title] });
  expect(previewImport(store, exportData(source).content).collections.at(-1)).toMatchObject({ name: 'Trips (imported)', records: 1, same: 0, twin: { name: 'Trips' } });
  expect(importData(store, exportData(source).content)).toEqual({ collections: 1, records: 1, same: 0 });
  expect(names(store).slice(5)).toEqual(['Trips', 'Trips (imported)']);
});

test('no two collections get the same name, also for long names and names from an earlier import', () => {
  const source = open();
  for (const name of ['Trips', 'trips', 'L'.repeat(120)]) add(source, source.createCollection({ name, fields: [title] }).id, { title: name.slice(0, 5) });
  const { content } = exportData(source);
  const store = open();
  for (let n = 0; n < 3; n += 1) importData(store, content, 'add');
  const made = names(store).slice(5);
  expect(made).toEqual(['Trips', 'trips (imported)', 'L'.repeat(120), 'Trips (imported 2)', 'trips (imported 3)', 'L'.repeat(109) + ' (imported)',
    'Trips (imported 4)', 'trips (imported 5)', 'L'.repeat(107) + ' (imported 2)']);
  expect(made.every((name) => name.length <= 120)).toBe(true);
  // An export of copies does not pile up the word, and finds itself.
  const next = exportData(store).content;
  expect(importData(store, next, 'skip').records).toBe(0);
  importData(store, next, 'add');
  expect(new Set(names(store).map((name) => name.toLowerCase())).size).toBe(names(store).length);
  expect(names(store).some((name) => /imported.*imported/.test(name))).toBe(false);
});

test('one record is said as one, in both languages', () => {
  for (const [key, n, english, vietnamese] of [
    ['records.count', 1, '1 record', '1 bản ghi'], ['records.count', 2, '{n} records', '{n} bản ghi'], ['records.count', 0, '{n} records', '{n} bản ghi'],
    ['import.run', 1, 'Import 1 record', 'Nhập 1 bản ghi'], ['import.done', 1, 'Imported 1 record', 'Đã nhập 1 bản ghi'],
    ['data.collections', 1, '1 dataset', '1 bộ dữ liệu'], ['transfer.same', 1, '1 record looks the same as one you already have.', '1 bản ghi giống với bản ghi bạn đang có.'],
  ] as const) expect([en[counted(key, n)], vi[counted(key, n)]]).toEqual([english, vietnamese]);
});

test('a record the built-in collection would refuse keeps its values in a collection apart', () => {
  const source = open();
  add(source, 'default-tasks', { title: 'Weed' });
  const content = changed(source, (item) => { if (item.id === 'default-tasks') item.records[0]!.due_date = 'soon'; });
  const store = open();
  expect(previewImport(store, content).collections[1]).toMatchObject({ name: 'Tasks (imported)', because: { from: 'default-tasks' } });
  importData(store, content);
  expect(store.getCollection('default-tasks').count).toBe(0);
  expect(rows(store, named(store, 'Tasks (imported)')[0]!.id)[0]).toMatchObject({ title: 'Weed', due_date: 'soon' });
});

test('a [[title]] still finds its record after that was renamed, and older exports go by title', () => {
  const source = open();
  const ada = add(source, 'default-contacts', { name: 'Ada' });
  add(source, 'default-notes', { title: 'Call', body: '[[Ada]]' });
  add(source, 'default-notes', { title: 'Ada' });
  const { content } = exportData(source);
  source.updateRecord(ada.id, { name: 'Ada Byron' });
  const renamed = open();
  importData(renamed, exportData(source).content);
  expect(linked(renamed, find(renamed, 'default-notes', 'Call')[0]!.id)).toEqual([find(renamed, 'default-contacts', 'Ada Byron')[0]!.id]);

  const old = JSON.parse(content);
  delete old.wikilinks;
  for (const item of old.collections) { delete item.id; delete item.recordIds; delete item.createdAt; }
  old.collections = old.collections.filter((item: { kind: string }) => item.kind !== 'dataset');
  const store = open();
  const here = add(store, 'default-notes', { title: 'Ada', body: 'Already here' });
  importData(store, JSON.stringify(old));
  expect(store.listCollections()).toHaveLength(5);
  const target = linked(store, find(store, 'default-notes', 'Call')[0]!.id)[0]!;
  expect(target).not.toBe(here.id);
  expect(store.getRecord(target).collectionId).toBe('default-notes');
});

test('a dataset is only left out whole: one changed record brings all of it, and that is said first', () => {
  const { store, club, content } = full();
  const autumn = add(store, club.id, { title: 'Autumn' });
  expect(previewImport(store, content).collections.at(-1)).toMatchObject({ into: club.id, records: 1, same: 1 });
  const later = exportData(store).content;
  store.updateRecord(autumn.id, { title: 'Autumn 2026' });
  const line = previewImport(store, later).collections.at(-1)!;
  expect(line).toMatchObject({ name: 'Garden club (imported)', records: 2, same: 0, twin: { name: 'Garden club', same: 1 } });
  expect(line.into).toBeUndefined();
  // Some of its records are here, so nothing happens without a choice.
  expect(() => importData(store, later)).toThrow('import_same');
  importData(store, later, 'skip');
  expect(names(store).slice(5)).toEqual(['Garden club', 'Garden club (imported)']);
});

test('an import that fails in the middle changes nothing', () => {
  const { content } = full();
  const document = JSON.parse(content);
  document.collections[0].fields.push({ key: 'mood', label: 'Mood', type: 'text' });
  document.relationships[0].target = 'missing';
  const store = open();
  const before = all(store);
  expect(() => importData(store, JSON.stringify(document))).toThrow('invalid_import');
  expect(all(store)).toEqual(before);
});

test('parts of a file that a newer Lumen wrote are named, before and after the import', () => {
  const { content } = full();
  const store = open();
  // Everything an export holds today is read back, so a new section cannot be forgotten here.
  const source = open();
  const note = add(source, 'default-notes', { title: 'Opening' });
  source.db.run("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES ('f', ?, 'Venue', 'Harbour', 1, 'current', 'user', 1)", [note.id]);
  const facts = exportData(source).content;
  expect(JSON.parse(facts)).toMatchObject({ facts: [{}] });
  for (const complete of [content, facts]) expect(previewImport(store, complete).unread).toBeUndefined();
  const document = JSON.parse(content);
  Object.assign(document, { tables: [{ record: 'x' }], files: [{ name: 'a.md' }], notes: [], later: null });
  document.collections[0].tint = 'green';
  document.collections[0].fields[0].hint = 'Say it short';
  document[`${'long '.repeat(20)}`] = 1;
  const newer = JSON.stringify(document);
  const unread = ['tables', 'files', 'long '.repeat(8), 'tint', 'hint'];
  expect(previewImport(store, newer).unread).toEqual(unread);
  expect(importData(store, newer)).toEqual({ collections: 5, records: 5, same: 0, unread });
  expect(find(store, 'default-notes', 'Plan')).toHaveLength(1);
  const many = JSON.stringify({ ...JSON.parse(content), ...Object.fromEntries(Array.from({ length: 500 }, (_, n) => [`part${n}`, 1])) });
  expect(previewImport(store, many).unread).toHaveLength(20);
});

test('a hidden value under the key of a link here is kept apart, and the record can still be edited', () => {
  const source = open();
  const task = add(source, 'default-tasks', { title: 'Order seeds' });
  add(source, 'default-events', { title: 'Sowing', start_date: '2026-03-01', end_date: '2026-03-01' });
  add(source, 'default-events', { title: 'Harvest', start_date: '2026-09-01', end_date: '2026-09-01' });
  // Written by hand: Events without the field for tasks, but with values under its key.
  const content = changed(source, (item) => {
    if (item.id !== 'default-events') return;
    item.fields = item.fields.filter(({ key }) => key !== 'tasks');
    for (const record of item.records) delete record.tasks;
    Object.assign(item.records[0]!, { tasks: 'not a record id', tasks_2: 'taken' });
    Object.assign(item.records[1]!, { tasks: task.id });
  });
  const store = open();
  importData(store, content);
  const [sowing, harvest] = [find(store, 'default-events', 'Sowing')[0]!, find(store, 'default-events', 'Harvest')[0]!];
  expect(sowing.data).toMatchObject({ tasks_2: 'taken', tasks_3: 'not a record id' });
  expect(harvest.data).toMatchObject({ tasks_2: task.id });
  for (const event of [sowing, harvest]) {
    expect(event.data.tasks ?? null).toBeNull();
    expect(store.updateRecord(event.id, { ...event.data, title: 'Moved' }).data.title).toBe('Moved');
    store.updateRecord(event.id, event.data);
  }
  // Still known as the same records when the file comes again.
  expect(importData(store, content, 'skip')).toEqual({ collections: 0, records: 0, same: 3 });
});

test('direct links that are gone between records here are counted first, and stay gone', () => {
  const { store, content } = full();
  const links = new RelationshipStore(store.db, store.links);
  expect(previewImport(store, content).links).toBeUndefined();
  links.remove(links.edges()[0]!.id);
  expect(previewImport(store, content).links).toBe(1);
  importData(store, content, 'skip');
  expect(links.edges()).toEqual([]);
  // The same link the other way round, or in other capitals, is not gone.
  const [plan, event] = [find(store, 'default-notes', 'Plan')[0]!, find(store, 'default-events', 'Sowing')[0]!];
  links.create({ sourceId: event.id, targetId: plan.id, label: 'About' });
  expect(previewImport(store, content).links).toBeUndefined();
  // Nothing of the file is here, so nothing is left out.
  expect(previewImport(open(), content).links).toBeUndefined();
  const broken = JSON.parse(content);
  broken.relationships.push(null, { source: 1 }, 'x');
  expect(previewImport(store, JSON.stringify(broken)).links).toBeUndefined();
});

test('a block that shows records of a dataset shows them from the imported one', () => {
  const store = open();
  const books = store.createCollection({ name: 'Books', fields: [title] });
  add(store, books.id, { title: 'Tides' });
  const live = (id: string) => `Reading:\n\n\`\`\`records To read\nFrom: Books (new) (${id})\nRows: 5\n\`\`\`\n\n~~~number\nCount: records\nFrom: Tasks (default-tasks)\n~~~\nFrom: a letter (${books.id})`;
  add(store, 'default-notes', { title: 'Plan', body: live(books.id) });
  const content = exportData(store).content;
  const other = open();
  importData(other, content);
  const [there] = named(other, 'Books');
  expect(there!.id).not.toBe(books.id);
  // Only the block changes. The same words outside one are the person's own.
  expect(find(other, 'default-notes', 'Plan')[0]!.data.body).toBe(live(there!.id).replace(`a letter (${there!.id})`, `a letter (${books.id})`));
  // The same file again finds everything here already.
  expect(previewImport(other, content).again).toBeDefined();
  importData(other, content, 'skip');
  expect(find(other, 'default-notes', 'Plan')).toHaveLength(1);
  expect(named(other, 'Books')).toHaveLength(1);
});
