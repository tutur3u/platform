import { expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { Field } from '../src/domain/fields';
import { relationMatcher, resolveRelations } from '../src/domain/resolve-relations';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const title: Field = { key: 'title', label: 'Title', type: 'text' };
const relation = (target: string): Field => ({ key: 'people', label: 'People', type: 'relation', target });

test('matches Unicode titles in oldest order, prefers ids, and requires exact titles', () => {
  const match = relationMatcher([
    { id: 'one', title: 'Ánh sáng' }, { id: 'two', title: 'ÁNH SÁNG' }, { id: 'three', title: 'two' },
  ]);
  expect(match('A\u0301NH SÁNG')).toBe('one');
  expect(match('two')).toBe('two');
  expect(match('sáng')).toBeUndefined();
});

test('leaves input intact, resolves cells in their targets, and caps unresolved values at 200', () => {
  const row = { title: 'First', people: 'Person, person, unknown' };
  const list = Array.from({ length: 201 }, (_, i) => ({ title: String(i), people: `missing ${i}` }));
  const output = resolveRelations([title, relation('team')], [row, ...list], (target) =>
    target === 'team' ? [{ id: 'p1', title: 'Person' }] : []);
  expect(row.people).toBe('Person, person, unknown');
  expect(output.records[0]).toEqual({ title: 'First', people: ['p1', 'p1'] });
  expect(output.unresolved[0]).toEqual({ row: 0, field: 'people', value: 'unknown' });
  expect(output.unresolved).toHaveLength(200);
});

test('a title with a comma in it is one record, and only then its parts are looked for', () => {
  const people = [{ id: 'a', title: 'Tan' }, { id: 'b', title: 'Partners' }, { id: 'c', title: 'Tan, Partners' }];
  const cells = (cell: string) => (resolveRelations([title, relation('team')], [{ people: cell }], () => people).records[0] as { people: string[] }).people;
  expect([cells('Tan, Partners'), cells('Partners, Tan')]).toEqual([['c'], ['b', 'a']]);
});

test('bulk route resolves live target titles only when requested and retains its legacy response', async () => {
  const { home, cleanup } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    const team = app.store.createCollection({ name: 'Team', fields: [title] });
    const [ada, , deleted] = app.store.createRecords(team.id, [{ title: 'Ada' }, { title: 'Ada' }, { title: 'Deleted' }]);
    app.store.updateRecord(ada!.id, { title: 'Ada' });
    app.store.deleteRecord(deleted!.id);
    const notes = app.store.createRecords('default-notes', [{ title: 'Other' }]);
    const project = app.store.createCollection({ name: 'Project', fields: [title, relation(team.id)] });
    const bulk = (data: unknown) => dispatch(app.routes, new Request(`http://lumen.test/api/collections/${project.id}/records/bulk`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
    }));
    const result = await bulk({
      items: [{ title: 'One', people: `ADA, ${ada!.id}, Deleted, ${notes[0]!.id}` }, { title: 'Two', people: 'Unknown' }],
      resolveRelations: true,
    });
    expect(result).toMatchObject({
      records: [{ data: { title: 'One', people: ada!.id } }, { data: { title: 'Two', people: null } }],
      unresolved: [
        { row: 0, field: 'people', value: 'Deleted' }, { row: 0, field: 'people', value: notes[0]!.id },
        { row: 1, field: 'people', value: 'Unknown' },
      ],
    });
    expect(await bulk({ items: [{ title: 'Legacy', people: ada!.id }] })).toMatchObject([{ data: { title: 'Legacy', people: ada!.id } }]);
    await expect(bulk({ items: [{ title: 'Legacy', people: 'Ada' }] })).rejects.toMatchObject({ code: 'invalid_record' });
  } finally {
    app.close();
    cleanup();
  }
});
