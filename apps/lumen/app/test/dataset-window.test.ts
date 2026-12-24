import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import { dispatch } from '../src/server/router';
import { draftFields, type DraftField, toDraft } from '../src/ui/lib/dataset-draft';
import type { Collection, Field } from '../src/ui/types';
import { memoryKeychain, temporaryHome } from './helpers';

const NAME: Field = { key: 'title', label: 'Name', type: 'text' };
const SIZE: Field = { key: 'size', label: 'Size', type: 'choice', options: ['small', 'wide, flat'] };
const HEIGHT: Field = { key: 'height', label: 'Height', type: 'number' };
let app: ReturnType<typeof openApp>;
let clean: () => void;
let id: string;
beforeEach(() => {
  const { home, cleanup } = temporaryHome();
  app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  clean = cleanup;
  id = app.store.createCollection({ name: 'Plants', fields: [NAME, SIZE, HEIGHT] }).id;
});
afterEach(() => { app.close(); clean(); });

const fields = () => app.store.getCollection(id).fields as Field[];
const patch = async (body: object, to = id) => {
  try {
    return await dispatch(app.routes, new Request(`http://localhost/api/collections/${to}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })) as Collection;
  } catch (error) {
    if (error instanceof LumenError) return error.code;
    throw error;
  }
};
/** The window as it opens now. It is saved later, with what somebody changed in its rows. */
function open() {
  const was = fields();
  return (change: (rows: DraftField[]) => DraftField[], more: object = {}) => patch({ fields: draftFields(change(was.map(toDraft)), was), was, ...more });
}
const row = (label: string, more: Partial<DraftField> = {}): DraftField => ({ label, type: 'text', options: '', target: '', ...more });
const change = (key: string, next: Partial<DraftField>) => (rows: DraftField[]) => rows.map((each) => each.key === key ? { ...each, ...next } : each);

test('what was added, renamed or taken out while the window was open stays so', async () => {
  const save = open();
  const light: Field = { key: 'light', label: 'Light', type: 'text' };
  app.store.updateFields(id, [NAME, { ...SIZE, label: 'Width', options: [...SIZE.options!, 'tiny'] }, light]);
  app.store.renameCollection(id, 'Garden');
  await save((rows) => [...change('title', { label: 'Plant' })(rows), row('Spot')]);
  expect(fields()).toEqual([{ ...NAME, label: 'Plant' }, { ...SIZE, label: 'Width', options: ['small', 'wide, flat', 'tiny'] }, light, { key: 'spot', label: 'Spot', type: 'text' }]);
  expect(app.store.getCollection(id).name).toBe('Garden');
});

test('a window that nobody typed in changes nothing, also not a choice with a comma', async () => {
  const before = fields();
  const versions = () => (app.db.query('SELECT count(*) AS n FROM collection_versions').get() as { n: number }).n;
  const count = versions();
  await open()((rows) => rows);
  expect([fields(), versions()]).toEqual([before, count]);
});

test('a new field with the name of a removed one starts empty', async () => {
  const [fern] = app.store.createRecords(id, [{ title: 'Fern', height: 30 }]);
  await open()((rows) => rows.filter(({ key }) => key !== 'height'));
  await open()((rows) => [...rows, row('Height', { type: 'number' })]);
  expect(fields().at(-1)).toEqual({ ...HEIGHT, key: 'height_2' });
  expect(app.store.getRecord(fern!.id).data.height_2 ?? null).toBeNull();
  // Taken out and added again in one go, it is a new one as well.
  await open()((rows) => [...rows.filter(({ key }) => key !== 'height_2'), row('Height', { type: 'number' })]);
  expect(fields().at(-1)!.key).toBe('height_3');
});

test('choices that both sides added or took out come together', async () => {
  const save = open();
  app.store.updateFields(id, [NAME, { ...SIZE, options: ['wide, flat', 'Large', 'tiny'] }, HEIGHT]);
  const [fern] = app.store.createRecords(id, [{ title: 'Fern', size: 'Large' }]);
  // Its rows show choices with commas in between, so this one is two now.
  await save(change('size', { options: 'small, wide, flat, large' }));
  // A record has "Large" already, so it is not written another way.
  expect(fields()[1]!.options).toEqual(['wide', 'flat', 'Large', 'tiny']);
  expect(app.store.updateRecord(fern!.id, { title: 'Tall fern', size: 'Large' }).data.size).toBe('Large');
  // A choice from before that is written another way in the window is so afterwards, whatever else was added.
  const again = open();
  app.store.updateFields(id, [NAME, { ...SIZE, options: ['wide', 'flat', 'Large', 'tiny', 'huge'] }, HEIGHT]);
  await again(change('size', { options: 'Wide, flat, Large, tiny' }));
  expect(fields()[1]!.options).toEqual(['Wide', 'flat', 'Large', 'tiny', 'huge']);
});

test('the same field changed on both sides is not saved, and neither is the rest', async () => {
  const other = (next: Field[]) => { app.store.updateFields(id, [NAME, SIZE, HEIGHT]); const save = open(); app.store.updateFields(id, next); return save; };
  const refused = async (save: ReturnType<typeof open>, edit: (rows: DraftField[]) => DraftField[]) => {
    const before = app.store.getCollection(id);
    expect(await save((rows) => [...edit(rows), row('Spot')], { name: 'Garden' })).toBe('dataset_changed');
    expect(app.store.getCollection(id)).toEqual(before);
  };
  await refused(other([NAME, SIZE, { ...HEIGHT, label: 'Tall' }]), change('height', { label: 'Length' }));
  await refused(other([NAME, SIZE, { ...HEIGHT, type: 'text' }]), change('height', { type: 'date' }));
  await refused(other([NAME, { key: 'size', label: 'Size', type: 'text' }, HEIGHT]), change('size', { options: 'small, large' }));
  // It is gone, and what was typed in it would be lost.
  await refused(other([NAME, SIZE]), change('height', { label: 'Length' }));
  // The same change on both sides is no conflict.
  expect(await other([NAME, SIZE, { ...HEIGHT, label: 'Length' }])(change('height', { label: 'Length' }))).toMatchObject({ fields: [NAME, SIZE, { ...HEIGHT, label: 'Length' }] });
});

test('odd lists and built-in datasets are refused, and a dataset with a link to an archived one is not', async () => {
  const before = fields();
  for (const body of [
    { fields: [NAME, { ...HEIGHT, key: 'other' }], was: before }, { fields: [NAME, NAME], was: before }, { fields: [], was: before }, { fields: before, was: 'all' }, { fields: before, was: [] },
    { fields: [...before, { label: ' ', type: 'text' }], was: before }, { fields: [...before, { label: 'Pot', type: 'relation' }], was: before },
    { fields: [...before, ...Array.from({ length: 28 }, (_, n) => ({ label: `F${n}`, type: 'text' }))], was: before },
  ]) expect(await patch(body)).toBe('invalid_fields');
  expect(await patch({ fields: [...before, { label: 'Pot', type: 'relation', target: 'nowhere' }], was: before })).toBe('not_found');
  const tasks = app.store.getCollection('default-tasks').fields;
  expect(await patch({ fields: tasks, was: tasks }, 'default-tasks')).toBe('cannot_edit_default');
  expect(fields()).toEqual(before);
  const pots = app.store.createCollection({ name: 'Pots', fields: [NAME] }).id;
  app.store.updateFields(id, [...before, { key: 'pot', label: 'Pot', type: 'relation', target: pots }]);
  app.store.deleteCollection(pots);
  await open()((rows) => [...rows, row('Spot')]);
  expect(fields().map(({ key }) => key)).toEqual(['title', 'size', 'height', 'pot', 'spot']);
});

test('a dataset that is made gets a key for each field', () => {
  expect(draftFields([row(' Name '), row('Name', { type: 'choice', options: 'a, , b' }), row('Contact', { type: 'relation', target: 'default-contacts' })])).toEqual([
    { key: 'name', label: 'Name', type: 'text' }, { key: 'name_2', label: 'Name', type: 'choice', options: ['a', 'b'] }, { key: 'contact', label: 'Contact', type: 'relation', target: 'default-contacts' }]);
});
