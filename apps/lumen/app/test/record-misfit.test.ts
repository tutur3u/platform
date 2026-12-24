import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { misfit } from '../src/domain/fields';
import { LumenError } from '../src/errors';

let store: Store;
beforeEach(() => { store = new Store(openDatabase(':memory:')); });
afterEach(() => store.db.close());
const codeOf = (work: () => unknown) => { try { work(); return 'fine'; } catch (error) { if (error instanceof LumenError) return error.code; throw error; } };

test('an entry whose value does not fit its field any more can be saved, and the value stays until it is changed', () => {
  const { id, fields } = store.createCollection({ name: 'Boats', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'it', label: 'It', type: 'text' }] });
  const boat = store.createRecords(id, [{ name: 'Mo', it: 'about 12' }])[0]!.id;
  store.updateFields(id, [fields[0]!, { ...fields[1]!, type: 'number' }]);
  expect(store.updateRecord(boat, { name: 'Moana', it: 'about 12' }).data).toEqual({ name: 'Moana', it: 'about 12' });
  // Only that very value stays. Any other one has to fit.
  expect(codeOf(() => store.updateRecord(boat, { name: 'Moana', it: 'about 13' }))).toBe('invalid_record');
  expect(codeOf(() => store.createRecords(id, [{ name: 'New', it: 'about 12' }]))).toBe('invalid_record');
  expect(store.updateRecord(boat, { name: 'Moana', it: '12' }).data.it).toBe(12);
});
test('a value fits when its field could be saved with it', () => {
  const it = { key: 'it', label: 'It' };
  expect([misfit({ ...it, type: 'date' }, 'soon'), misfit({ ...it, type: 'date' }, '2026-05-03'), misfit({ ...it, type: 'choice', options: ['Open'] }, 'Lost'), misfit({ ...it, type: 'boolean' }, 'maybe'), misfit({ ...it, type: 'boolean' }, false), misfit({ ...it, type: 'number' }, null)]).toEqual([true, false, true, true, false, false]);
});
