import { afterEach, beforeEach, expect, test } from 'bun:test';
import { type ActionCall, applyAction, previewAction, undoActions } from '../src/actions';
import { openDatabase } from '../src/db/database';
import { RelationshipStore } from '../src/db/relationships';
import { Store } from '../src/db/store';
import { LumenError } from '../src/errors';

let at: { store: Store; relationships: RelationshipStore };
beforeEach(() => { const store = new Store(openDatabase(':memory:')); at = { store, relationships: new RelationshipStore(store.db, store.links) }; });
afterEach(() => at.store.db.close());
const codeOf = (work: () => unknown) => { try { work(); return 'fine'; } catch (error) { if (error instanceof LumenError) return error.code; throw error; } };
const doIt = (call: ActionCall) => applyAction(at, call, previewAction(at, call).seen);
const suppliers: ActionCall = { name: 'dataset.create', input: { name: 'Suppliers', fields: [{ label: 'Name', type: 'text' }, { label: 'Giá', type: 'number' }, { label: 'Contact', type: 'relation', target: 'default-contacts' }, { label: 'State', type: 'choice', options: ['Open', 'Closed'] }] } };
const names = () => at.store.listCollections().map(({ name }) => name);
const made = () => at.store.listCollections().find(({ name }) => name === 'Suppliers')!;

test('a dataset is made as it was shown, and Undo takes it away again', () => {
  const before = names();
  const { look, seen } = previewAction(at, suppliers);
  expect(names()).toEqual(before);
  const receipt = applyAction(at, suppliers, seen);
  expect(made().fields).toEqual((look as { fields: unknown }).fields as never);
  expect(made().fields.map(({ key, type }) => [key, type])).toEqual([['name', 'text'], ['gia', 'number'], ['contact', 'relation'], ['state', 'choice']]);
  expect(JSON.stringify(receipt)).not.toMatch(/Suppliers|Open|Contact/);
  undoActions(at, [receipt]);
  expect(names()).toEqual(before);
});
test('Undo leaves a dataset that somebody filled or renamed since', () => {
  const receipt = doIt(suppliers);
  const id = made().id;
  const [record] = at.store.createRecords(id, [{ name: 'Acme' }]);
  expect(codeOf(() => undoActions(at, [receipt]))).toBe('action_changed');
  expect(at.store.getRecord(record!.id).data.name).toBe('Acme');
  at.store.deleteCollection(id);
  // It is gone already, which is what Undo is for.
  expect(codeOf(() => undoActions(at, [receipt]))).toBe('fine');
  const other = doIt(suppliers);
  at.store.renameCollection(made().id, 'Partners');
  expect(codeOf(() => undoActions(at, [other]))).toBe('action_changed');
});
test('nothing is written when it would be another thing than what was shown', () => {
  const { seen } = previewAction(at, suppliers);
  doIt(suppliers);
  expect(codeOf(() => applyAction(at, suppliers, seen))).toBe('action_changed');
  expect(names().filter((name) => name === 'Suppliers')).toHaveLength(1);
  for (const call of [{ name: 'dataset.drop', input: {} }, { name: 'constructor', input: {} }, { name: 'dataset.create', input: { name: 'X', fields: [], id: 'default-notes' } }]) expect(codeOf(() => previewAction(at, call as never))).toBe('invalid_request');
  expect(codeOf(() => previewAction(at, { name: 'dataset.create', input: { name: 'X', fields: [{ label: 'Name', type: 'text' }, { label: 'Of', type: 'relation', target: 'nowhere' }] } }))).toBe('not_found');
});
test('a new field comes last, and Undo takes it away only while it is empty and as it was', () => {
  const { id } = at.store.createCollection({ name: 'Plants', fields: [{ key: 'name', label: 'Name', type: 'text' }] });
  const record = at.store.createRecords(id, [{ name: 'Fern' }])[0]!.id;
  const add = (label: string, type: 'number' | 'boolean' = 'number') => doIt({ name: 'field.add', input: { collectionId: id, field: { label, type } } });
  const keys = () => at.store.getCollection(id).fields.map(({ key }) => key);
  const [height, alive] = [add('Height'), add('Alive', 'boolean')];
  expect(keys()).toEqual(['name', 'height', 'alive']);
  // Saving the record writes a "no" that nobody chose.
  at.store.updateRecord(record, { name: 'Fern', height: 0 });
  expect(codeOf(() => undoActions(at, [height]))).toBe('action_changed');
  undoActions(at, [alive]);
  at.store.updateRecord(record, { name: 'Fern', height: null });
  undoActions(at, [height]);
  expect(keys()).toEqual(['name']);
  const again = add('Height');
  at.store.updateFields(id, at.store.getCollection(id).fields.map((field) => field.type === 'number' ? { ...field, label: 'Size' } : field));
  expect(codeOf(() => undoActions(at, [again]))).toBe('action_changed');
});
test('a new field never brings back the values of one that was removed', () => {
  const { id, fields } = at.store.createCollection({ name: 'Plants', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'height', label: 'Height', type: 'text' }] });
  const record = at.store.createRecords(id, [{ name: 'Fern', height: 'very tall' }])[0]!.id;
  at.store.updateFields(id, [fields[0]!]);
  doIt({ name: 'field.add', input: { collectionId: id, field: { label: 'Height', type: 'number' } } });
  expect(at.store.getCollection(id).fields[1]).toMatchObject({ key: 'height_2', label: 'Height' });
  expect(at.store.updateRecord(record, { name: 'Fern', height_2: 30 }).data.height_2).toBe(30);
});
test('a built-in dataset keeps the names of its fields, and a full one takes no more', () => {
  const add = (collectionId: string): ActionCall => ({ name: 'field.add', input: { collectionId, field: { label: 'Zalo', type: 'text' } } });
  expect(codeOf(() => previewAction(at, { name: 'field.rename', input: { collectionId: 'default-contacts', key: 'phone', to: 'Zalo' } }))).toBe('cannot_edit_default');
  const { id } = at.store.createCollection({ name: 'Wide', fields: Array.from({ length: 30 }, (_, index) => ({ key: `f${index}`, label: `F${index}`, type: 'text' })) });
  expect(codeOf(() => previewAction(at, add(id)))).toBe('invalid_fields');
});
