// What the fields of a record are called for a model. Everything is invented.
import { afterEach, expect, test } from 'bun:test';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { recordWriter } from '../src/generate/record-line';

const open: Store[] = [];
afterEach(() => { while (open.length) open.pop()!.db.close(); });
const text = (key: string, label: string) => ({ key, label, type: 'text' as const });

/** The JSON a model gets of a boat, after `change` renamed or removed fields. */
function boat(fields: ReturnType<typeof text>[], data: Record<string, string>, change?: ReturnType<typeof text>[]) {
  const store = new Store(openDatabase(':memory:'));
  open.push(store);
  const { id } = store.createCollection({ name: 'Boats', fields });
  const [record] = store.createRecords(id, [data], 'user');
  if (change) store.updateFields(id, change);
  const { text: written } = recordWriter(store, {}).line({ record: store.getRecord(record!.id), title: 'Tern' }, 1, '', () => true);
  return JSON.parse(/\{.*\}$/s.exec(written(''))![0]) as unknown;
}

test('a removed field keeps its value and its name, whatever another one is called now', () => {
  const fields = [text('name', 'Name'), text('status', 'Status'), text('state', 'State')];
  const data = { name: 'Tern', status: 'FOR SALE', state: 'SOLD' };
  for (const label of ['status', 'Status', 'STATUS']) expect(boat(fields, data, [text('name', 'Name'), text('state', label)])).toEqual({ name: 'Tern', status: 'FOR SALE', [`${label} (2)`]: 'SOLD' });
  // An empty one is kept with the record too, so its name stays taken, though nothing empty is sent.
  expect(boat(fields, { name: 'Tern', state: 'SOLD' }, [text('name', 'Name'), text('state', 'Status')])).toEqual({ name: 'Tern', 'Status (2)': 'SOLD' });
  // A record that never had the removed field.
  expect(boat([text('name', 'Name'), text('state', 'State')], { name: 'Tern', state: 'SOLD' }, [text('name', 'Name'), text('state', 'Status')])).toEqual({ name: 'Tern', Status: 'SOLD' });
});

test('no value is lost, however the fields are called', () => {
  const labels = ['Title', 'section', 'Excerpt', 'b', 'B', 'c', 'Đ', 'd', '__proto__', 'constructor', '?', 'Berth'];
  const data = Object.fromEntries(labels.map((_, n) => [`f${n}`, `value ${n}`]));
  const made = boat(labels.map((label, n) => text(`f${n}`, label)), data) as object;
  expect(Object.entries(made)).toEqual(labels.map((label, n) => [label, `value ${n}`]));
});

test('links called "section" and "excerpt" do not take the place of the text of an excerpt', () => {
  const store = new Store(openDatabase(':memory:'));
  open.push(store);
  const crews = store.createCollection({ name: 'Crews', fields: [text('name', 'Name')] }).id;
  const [ash, birch] = store.createRecords(crews, [{ name: 'Ash crew' }, { name: 'Birch crew' }], 'user');
  const link = (key: string, label: string) => ({ key, label, type: 'relation' as const, target: crews });
  const boats = store.createCollection({ name: 'Boats', fields: [text('name', 'Name'), link('f1', 'section'), link('f2', 'Excerpt'), link('f3', 'Sails with')] }).id;
  const [record] = store.createRecords(boats, [{ name: 'Tern', f1: [ash!.id], f2: [birch!.id], f3: [ash!.id] }], 'user');
  const { text: written } = recordWriter(store, {}).line({ record: record!, title: 'Tern', hit: { path: ['Hull'], excerpt: 'Oak planks.' } }, 1, '', () => true);
  expect(written('')).toEndWith('{"title":"Tern","section":["Hull"],"excerpt":"Oak planks.","section (2)":"Ash crew","Excerpt (2)":"Birch crew","Sails with":"Ash crew"}');
});
