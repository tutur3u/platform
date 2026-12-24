import { afterEach, beforeEach, expect, test } from 'bun:test';
import { type ActionCall, applyAction, previewAction, undoActions } from '../src/actions';
import { openDatabase } from '../src/db/database';
import { RelationshipStore } from '../src/db/relationships';
import { Store } from '../src/db/store';
import type { RecordData } from '../src/domain/fields';
import { LumenError } from '../src/errors';

let at: { store: Store; relationships: RelationshipStore };
let boats: string;
beforeEach(() => {
  const store = new Store(openDatabase(':memory:'));
  at = { store, relationships: new RelationshipStore(store.db, store.links) };
  boats = store.createCollection({ name: 'Boats', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'state', label: 'State', type: 'choice', options: ['In use', 'Đã bán'] },
    { key: 'length', label: 'Length', type: 'number' }, { key: 'owner', label: 'Owner', type: 'relation', target: 'default-contacts' }] }).id;
});
afterEach(() => at.store.db.close());
const codeOf = (work: () => unknown) => { try { work(); return 'fine'; } catch (error) { if (error instanceof LumenError) return error.code; throw error; } };
const doIt = (call: ActionCall) => applyAction(at, call, previewAction(at, call).seen);
const undo = (...receipts: ReturnType<typeof doIt>[]) => at.store.db.transaction(() => undoActions(at, receipts))();
const fields = () => at.store.getCollection(boats).fields;
const labels = () => fields().map(({ label }) => label);
const boat = (data: RecordData) => at.store.createRecords(boats, [data])[0]!.id;
const data = (id: string) => at.store.getRecord(id).data;
/** A fact that follows a field, as an import leaves it. */
const fact = (record: string, field: string, label: string, value: string) => {
  const id = `${record}-${field}`;
  at.store.db.query("INSERT INTO facts (id, record_id, field, label, value, learned_at, state, actor, updated_at) VALUES (?, ?, ?, ?, ?, 1, 'current', 'user', 1)").run(id, record, field, label, value);
  return () => at.store.db.query('SELECT field, label, value, state FROM facts WHERE record_id = ?').all(record);
};

test('names change and come back, and a receipt holds none of them', () => {
  const receipts = [doIt({ name: 'dataset.rename', input: { collectionId: boats, to: 'Ships' } }), doIt({ name: 'field.rename', input: { collectionId: boats, key: 'length', to: 'Size' } })];
  expect([at.store.getCollection(boats).name, ...labels()]).toEqual(['Ships', 'Name', 'State', 'Size', 'Owner']);
  expect(JSON.stringify(receipts)).not.toMatch(/Boats|Ships|Size|Length/);
  undo(...receipts);
  expect([at.store.getCollection(boats).name, ...labels()]).toEqual(['Boats', 'Name', 'State', 'Length', 'Owner']);
  const again = doIt({ name: 'dataset.rename', input: { collectionId: boats, to: 'Ships' } });
  at.store.renameCollection(boats, 'Fleet');
  expect(codeOf(() => undo(again))).toBe('action_changed');
  expect(at.store.getCollection(boats).name).toBe('Fleet');
  expect(previewAction(at, { name: 'field.rename', input: { collectionId: boats, key: 'length', to: 'state' } }).look.same).toBe('state');
  expect(codeOf(() => previewAction(at, { name: 'dataset.rename', input: { collectionId: 'default-contacts', to: 'People' } }))).toBe('cannot_edit_default');
});
test('a field moves and goes back, but the one that names each entry stays first', () => {
  const receipt = doIt({ name: 'field.move', input: { collectionId: boats, key: 'owner', after: 'name' } });
  expect(labels()).toEqual(['Name', 'Owner', 'State', 'Length']);
  undo(receipt);
  expect(labels()).toEqual(['Name', 'State', 'Length', 'Owner']);
  expect(previewAction(at, { name: 'field.move', input: { collectionId: boats, key: 'state', after: 'name' } }).look.same).toBe('state');
  for (const call of [{ name: 'field.move', input: { collectionId: boats, key: 'name', after: 'state' } }, { name: 'field.remove', input: { collectionId: boats, key: 'name' } }] as ActionCall[]) expect(codeOf(() => previewAction(at, call))).toBe('invalid_fields');
});
test('a removed field comes back with its values, its place and its facts', () => {
  const id = boat({ name: 'Mo', length: 12 });
  const facts = fact(id, 'length', 'Length', '12');
  const call: ActionCall = { name: 'field.remove', input: { collectionId: boats, key: 'length' } };
  expect(previewAction(at, call)).toMatchObject({ look: { label: 'Length', count: 1 }, asks: ['deletes'] });
  const receipt = doIt(call);
  at.store.updateRecord(id, { name: 'Moana', state: 'In use' });
  expect([labels(), facts()]).toEqual([['Name', 'State', 'Owner'], [{ field: null, label: 'Length', value: '12', state: 'current' }]]);
  undo(receipt);
  expect([labels(), data(id).name, data(id).length, facts()]).toEqual([['Name', 'State', 'Length', 'Owner'], 'Moana', 12, [{ field: 'length', label: 'Length', value: '12', state: 'current' }]]);
});
test('choices are added, and not taken away once an entry has one', () => {
  const call: ActionCall = { name: 'choice.add', input: { collectionId: boats, key: 'state', options: ['in USE', 'Lost', 'lost'] } };
  const receipt = doIt(call);
  expect(fields()[1]!.options).toEqual(['In use', 'Đã bán', 'Lost']);
  const id = boat({ name: 'Mo', state: 'Lost' });
  expect(codeOf(() => undo(receipt))).toBe('action_changed');
  at.store.updateRecord(id, { name: 'Mo', state: 'In use' });
  undo(receipt);
  expect(fields()[1]!.options).toEqual(['In use', 'Đã bán']);
  expect(codeOf(() => previewAction(at, { ...call, input: { ...call.input, key: 'length' } } as ActionCall))).toBe('invalid_fields');
});
test('a built-in field takes more choices and gives back only those', () => {
  const tasks = () => at.store.getCollection('default-tasks').fields.find(({ key }) => key === 'status')!.options!;
  const before = tasks();
  const receipt = doIt({ name: 'choice.add', input: { collectionId: 'default-tasks', key: 'status', options: ['Waiting for parts'] } });
  expect(tasks()).toEqual([...before, 'Waiting for parts']);
  undo(receipt);
  expect(tasks()).toEqual(before);
});
test('a choice gets its new name in every entry, and a fact stays the same fact', () => {
  const [sold, used] = [boat({ name: 'Mo', state: 'Đã bán' }), boat({ name: 'Ana', state: 'In use' })];
  const facts = fact(sold, 'state', 'State', 'Đã bán');
  const call: ActionCall = { name: 'choice.rename', input: { collectionId: boats, key: 'state', from: 'đã BÁN', to: 'Sold' } };
  expect(previewAction(at, call).look).toEqual({ label: 'State', from: 'Đã bán', to: 'Sold', count: 1 });
  const receipt = doIt(call);
  expect([data(sold).state, data(used).state, fields()[1]!.options]).toEqual(['Sold', 'In use', ['In use', 'Sold']]);
  expect(facts()).toEqual([{ field: 'state', label: 'State', value: 'Sold', state: 'current' }]);
  const later = boat({ name: 'Rau', state: 'Sold' });
  undo(receipt);
  expect([data(sold).state, data(later).state, data(used).state, fields()[1]!.options]).toEqual(['Đã bán', 'Đã bán', 'In use', ['In use', 'Đã bán']]);
  expect(facts()).toEqual([{ field: 'state', label: 'State', value: 'Đã bán', state: 'current' }]);
  expect(previewAction(at, { ...call, input: { ...call.input, to: 'in use' } } as ActionCall).look.same).toBe('state');
});
test('a word that was no choice stays with its entry when the choice of that name goes again', () => {
  const [old, used] = [boat({ name: 'Mo', state: 'Đã bán' }), boat({ name: 'Ana', state: 'In use' })];
  at.store.updateFields(boats, fields().map((each) => each.key === 'state' ? { ...each, options: ['In use'] } : each));
  const before = () => [data(old).state, data(used).state, fields()[1]!.options];
  const renamed = doIt({ name: 'choice.rename', input: { collectionId: boats, key: 'state', from: 'In use', to: 'Đã bán' } });
  expect(before()).toEqual(['Đã bán', 'Đã bán', ['Đã bán']]);
  undo(renamed);
  expect(before()).toEqual(['Đã bán', 'In use', ['In use']]);
  const added = doIt({ name: 'choice.add', input: { collectionId: boats, key: 'state', options: ['Đã bán'] } });
  undo(added);
  expect(before()).toEqual(['Đã bán', 'In use', ['In use']]);
  const again = doIt({ name: 'choice.add', input: { collectionId: boats, key: 'state', options: ['Đã bán'] } });
  at.store.updateRecord(used, { name: 'Ana', state: 'Đã bán' });
  expect(codeOf(() => undo(again))).toBe('action_changed');
});
test('an archived dataset comes back with its entries, links and connections, without what was deleted before', () => {
  const mai = at.store.createRecords('default-contacts', [{ name: 'Mai Tran' }])[0]!.id;
  const [mo, ana, old] = [boat({ name: 'Mo', owner: mai }), boat({ name: 'Ana' }), boat({ name: 'Old' })];
  const link = at.relationships.create({ sourceId: mai, targetId: ana, label: 'sails' }).relationship;
  at.store.deleteRecord(old);
  const call: ActionCall = { name: 'dataset.archive', input: { collectionId: boats } };
  expect(previewAction(at, call)).toMatchObject({ look: { name: 'Boats', count: 2 }, asks: ['deletes'] });
  const receipt = doIt(call);
  expect([codeOf(() => at.store.getCollection(boats)), codeOf(() => at.store.getRecord(mo)), at.relationships.forRecord(mai)]).toEqual(['not_found', 'not_found', []]);
  undo(receipt);
  expect(at.store.getCollection(boats)).toMatchObject({ name: 'Boats', count: 2 });
  expect([data(mo), data(ana).name, codeOf(() => at.store.getRecord(old))]).toEqual([{ name: 'Mo', state: null, length: null, owner: mai }, 'Ana', 'not_found']);
  expect(at.relationships.forRecord(mai).map(({ id }) => id)).toEqual([link.id]);
  expect(at.store.links.links(mai).incoming).toHaveLength(1);
  // A second press finds it there and changes nothing.
  expect(codeOf(() => undo(receipt))).toBe('fine');
});
test('without its history an archived dataset does not come back half', () => {
  boat({ name: 'Mo' });
  const receipt = doIt({ name: 'dataset.archive', input: { collectionId: boats } });
  at.store.db.query('DELETE FROM record_versions WHERE id NOT IN (SELECT max(id) FROM record_versions GROUP BY record_id)').run();
  expect(codeOf(() => undo(receipt))).toBe('plan_history_gone');
  expect(codeOf(() => at.store.getCollection(boats))).toBe('not_found');
});
