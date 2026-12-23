import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { MIGRATIONS } from '../src/db/database';
import { exportData, importData } from '../src/domain/data-transfer';
import { parseWikilinks } from '../src/domain/wikilinks';
import { outputSchema } from '../src/llm/prompts';
import { databasePath } from '../src/paths';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function open(home = temporaryHome()) {
  const app = openApp(home.home, { keychain: memoryKeychain() });
  cleanups.push(() => {
    app.db.close();
    home.cleanup();
  });
  return app;
}

const people = [
  { key: 'name', label: 'Name', type: 'text' as const },
  { key: 'about', label: 'About', type: 'longtext' as const },
];

describe('links migration', () => {
  test('a version 1 database keeps every row and gets its wikilinks indexed', () => {
    const home = temporaryHome();
    const db = new Database(databasePath(home.home), { create: true });
    db.exec(MIGRATIONS[0] as string);
    db.run('PRAGMA user_version = 1');
    db.run(
      `INSERT INTO collections (id, kind, name, fields, created_at, updated_at, updated_by)
       VALUES ('default-notes', 'notes', 'Notes', ?, 0, 0, 'old')`,
      [JSON.stringify([{ key: 'title', label: 'Title', type: 'text' }, { key: 'body', label: 'Body', type: 'longtext' }])]
    );
    const insert = db.prepare(
      `INSERT INTO records (id, collection_id, data, created_at, updated_at, updated_by) VALUES (?, 'default-notes', ?, ?, ?, 'old')`
    );
    insert.run('r-1', JSON.stringify({ title: 'Plan', body: 'See [[Budget]] and [[Missing]].' }), 1, 1);
    insert.run('r-2', JSON.stringify({ title: 'Budget', body: 'Numbers' }), 2, 2);
    db.close();

    const app = open(home);
    expect((app.db.query('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(MIGRATIONS.length);
    expect(app.store.listRecords('default-notes').records.map((record) => record.data.title).sort()).toEqual(['Budget', 'Plan']);
    const links = app.store.links.links('r-1').outgoing;
    expect(links.map((link) => [link.label, link.record?.id ?? null])).toEqual([
      ['Budget', 'r-2'],
      ['Missing', null],
    ]);
    expect(app.store.links.links('r-2').incoming.map((link) => link.record.id)).toEqual(['r-1']);
  });

  test('a database newer than this Lumen is refused, not changed', () => {
    const home = temporaryHome();
    cleanups.push(home.cleanup);
    const db = new Database(databasePath(home.home), { create: true });
    db.run(`PRAGMA user_version = ${MIGRATIONS.length + 1}`);
    db.close();
    expect(() => openApp(home.home, { keychain: memoryKeychain() })).toThrow();
  });
});

describe('wikilinks', () => {
  test('are parsed once each, with an optional shown text', () => {
    expect(parseWikilinks('[[A]] then [[b|the B]] and [[a]] again, not [[]] or [[x\ny]]')).toEqual(['A', 'b']);
  });

  test('resolve by title, stay attached through a rename, and wait for a missing record', () => {
    const app = open();
    const [plan] = app.store.createRecords('default-notes', [{ title: 'Plan', body: 'Needs [[Budget]] and [[Hiring]]' }]);
    const [budget] = app.store.createRecords('default-notes', [{ title: 'Budget', body: '' }]);
    // A record created after the link was written resolves it.
    expect(app.store.links.links(plan!.id).outgoing.find((link) => link.label === 'Budget')?.record?.id).toBe(budget!.id);
    app.store.updateRecord(budget!.id, { title: 'Budget 2027', body: '' });
    app.store.updateRecord(plan!.id, { title: 'Plan', body: 'Needs [[Budget]] and [[Hiring]] soon' });
    expect(app.store.links.links(plan!.id).outgoing.find((link) => link.label === 'Budget')?.record?.title).toBe('Budget 2027');
    expect(app.store.links.links(plan!.id).outgoing.find((link) => link.label === 'Hiring')?.record).toBeNull();
    const [hiring] = app.store.createRecords('default-tasks', [{ title: 'hiring', done: false }]);
    expect(app.store.links.links(plan!.id).outgoing.find((link) => link.label === 'Hiring')?.record?.id).toBe(hiring!.id);
  });

  test('a deleted target leaves the link unresolved, and a deleted source removes it', () => {
    const app = open();
    const [a, b] = app.store.createRecords('default-notes', [
      { title: 'A', body: 'to [[B]]' },
      { title: 'B', body: 'to [[A]]' },
    ]);
    app.store.deleteRecord(b!.id);
    expect(app.store.links.links(a!.id).outgoing[0]?.record).toBeNull();
    expect(app.store.links.links(a!.id).incoming).toEqual([]);
    app.store.deleteRecords([a!.id]);
    expect(app.db.query('SELECT COUNT(*) AS n FROM links').get()).toEqual({ n: 0 });
  });
});

describe('relation fields', () => {
  test('link to live records of their collection only', () => {
    const app = open();
    const team = app.store.createCollection({ name: 'People', fields: people });
    const [ada, grace] = app.store.createRecords(team.id, [{ name: 'Ada' }, { name: 'Grace' }]);
    const projects = app.store.createCollection({
      name: 'Projects',
      fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'owners', label: 'Owners', type: 'relation', target: team.id },
      ],
    });
    const [engine] = app.store.createRecords(projects.id, [{ title: 'Engine', owners: [ada!.id, grace!.id, ada!.id] }]);
    expect(engine!.data.owners).toBe(`${ada!.id},${grace!.id}`);
    expect(app.store.links.links(ada!.id).incoming).toEqual([
      { field: 'owners', kind: 'relation', record: { id: engine!.id, collectionId: projects.id, title: 'Engine' } },
    ]);
    const [note] = app.store.createRecords('default-notes', [{ title: 'Not a person' }]);
    expect(() => app.store.createRecords(projects.id, [{ title: 'Bad', owners: note!.id }])).toThrow('does not exist');
    expect(() => app.store.updateRecord(engine!.id, { title: 'Engine', owners: 'not an id!' })).toThrow();
    app.store.deleteRecord(grace!.id);
    expect(app.store.links.links(engine!.id).outgoing.map((link) => link.record?.id)).toEqual([ada!.id]);
  });

  test('need a target, cannot name a record, and are left out of what a model generates', () => {
    const app = open();
    expect(() => app.store.createCollection({ name: 'X', fields: [{ key: 'title', label: 'T', type: 'text' }, { key: 'r', label: 'R', type: 'relation' }] })).toThrow();
    expect(() => app.store.createCollection({ name: 'X', fields: [{ key: 'r', label: 'R', type: 'relation', target: 'default-notes' }] })).toThrow();
    const shape = outputSchema([
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'r', label: 'R', type: 'relation', target: 'default-notes' },
    ]).shape.records.element.shape;
    expect(Object.keys(shape)).toEqual(['title']);
  });
});

describe('graph and titles', () => {
  test('the graph holds live records and their resolved links', () => {
    const app = open();
    const [a, b] = app.store.createRecords('default-notes', [
      { title: 'Alpha', body: '[[Beta]] [[Nowhere]]' },
      { title: 'Beta', body: '' },
    ]);
    const graph = app.store.links.graph('default-notes');
    expect(graph.nodes.map((node) => node.title).sort()).toEqual(['Alpha', 'Beta']);
    expect(graph.edges).toEqual([{ source: a!.id, target: b!.id, field: 'body' }]);
    expect(graph.nodes[0]).not.toHaveProperty('status');
    app.store.createRecords('default-tasks', [{ title: 'Call', status: 'todo', due_date: '2026-12-24' }]);
    expect(app.store.links.graph('default-tasks').nodes[0]).toMatchObject({ title: 'Call', status: 'todo', date: '2026-12-24', updatedAt: expect.any(Number) });
    app.store.createRecords('default-notes', [{ title: 'Tagged', body: '', tags: 'garden, Sound' }]);
    expect(app.store.links.graph('default-notes').nodes.find((node) => node.title === 'Tagged')?.tags).toEqual(['garden', 'Sound']);
    expect(graph.nodes[0]).not.toHaveProperty('tags');
    expect(app.store.links.titles('alp').map((item) => item.title)).toEqual(['Alpha']);
    expect(app.store.links.titles('%').length).toBe(0);
    expect(app.store.links.neighbours([a!.id])).toEqual([b!.id]);
  });
});

describe('export and import of linked data', () => {
  test('relations point at the imported copies', () => {
    const source = open();
    const team = source.store.createCollection({ name: 'Team', fields: people });
    const projects = source.store.createCollection({
      name: 'Projects',
      fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'owners', label: 'Owners', type: 'relation', target: team.id },
      ],
    });
    const [ada] = source.store.createRecords(team.id, [{ name: 'Ada' }]);
    source.store.createRecords(projects.id, [{ title: 'Engine', owners: ada!.id }]);
    const { content } = exportData(source.store);

    const target = open();
    importData(target.store, content);
    const copies = target.store.listCollections();
    const team2 = copies.find((item) => item.name === 'Team')!;
    const projects2 = copies.find((item) => item.name === 'Projects')!;
    expect(team2.id).not.toBe(team.id);
    expect(projects2.fields[1]).toMatchObject({ type: 'relation', target: team2.id });
    const [ada2] = target.store.listRecords(team2.id).records;
    const [engine2] = target.store.listRecords(projects2.id).records;
    expect(ada2!.id).not.toBe(ada!.id);
    expect(engine2!.data.owners).toBe(ada2!.id);
    expect(target.store.links.links(engine2!.id).outgoing[0]?.record?.title).toBe('Ada');

    // Asked to add everything again, it makes a second, independent copy.
    importData(target.store, content, 'add');
    expect(target.store.listCollections().filter((item) => item.name.startsWith('Projects')).map((item) => item.name)).toEqual(['Projects', 'Projects (imported)']);
  });

  test('a relation into a collection missing from the snapshot becomes text without values', () => {
    const app = open();
    const team = app.store.createCollection({ name: 'Team', fields: people });
    const projects = app.store.createCollection({
      name: 'Projects',
      fields: [
        { key: 'title', label: 'Title', type: 'text' },
        { key: 'owners', label: 'Owners', type: 'relation', target: team.id },
      ],
    });
    const [ada] = app.store.createRecords(team.id, [{ name: 'Ada' }]);
    app.store.createRecords(projects.id, [{ title: 'Engine', owners: ada!.id }]);
    const document = JSON.parse(exportData(app.store).content);
    document.collections = document.collections.filter((item: { name: string }) => item.name === 'Projects');

    const target = open();
    importData(target.store, JSON.stringify(document));
    const copy = target.store.listCollections().find((item) => item.name === 'Projects')!;
    expect(copy.fields[1]).toEqual({ type: 'text', key: 'owners', label: 'Owners' });
    expect(target.store.listRecords(copy.id).records[0]!.data).toEqual({ title: 'Engine' });
  });
});
