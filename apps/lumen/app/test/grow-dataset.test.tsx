import { afterAll, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { LumenError } from '../src/errors';
import { HistoryStore } from '../src/data/history';
import { dispatch } from '../src/server/router';
import type { useGrowDataset } from '../src/ui/lib/grow-dataset';
import type { Field } from '../src/ui/types';
import { browserPage, eventually, rest } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';

const { home, cleanup } = temporaryHome();
const lumen = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
afterAll(() => { lumen.close(); cleanup(); });
const asked: string[] = [];
const page = browserPage(async (url, init) => {
  asked.push(`${init?.method ?? 'GET'} ${url}`);
  try {
    const answer: unknown = await dispatch(lumen.routes, new Request(`http://localhost${String(url)}`, init));
    return answer instanceof Response ? answer : Response.json(answer);
  } catch (error) {
    if (error instanceof LumenError) return Response.json({ error: error.code }, { status: error.status });
    throw error;
  }
});

const FIELDS: Field[] = [{ key: 'title', label: 'Name', type: 'text' }, { key: 'size', label: 'Size', type: 'choice', options: ['small', 'Đỏ'] }];
const plants = (fields = FIELDS) => lumen.store.createCollection({ name: 'Plants', fields }).id;
const fieldsOf = (id: string) => lumen.store.getCollection(id).fields as Field[];
const versions = (id: string) => (lumen.db.query('SELECT count(*) AS n FROM collection_versions WHERE collection_id = ?').get(id) as { n: number }).n;
const code = (work: Promise<unknown>) => work.then(() => 'fine', (error: { code: string }) => error.code);

/** What the pages use to add something, in a page of its own. */
async function growing<T>(use: (grow: ReturnType<typeof useGrowDataset>) => Promise<T>): Promise<T> {
  const [{ createRoot }, query, lib] = await Promise.all([import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/lib/grow-dataset')]);
  let grow: ReturnType<typeof useGrowDataset> | undefined;
  function Look() { grow = lib.useGrowDataset(); return null; }
  const client = new query.QueryClient();
  const shown = createRoot(page.document.getElementById('root') as unknown as Element);
  shown.render(<query.QueryClientProvider client={client}><Look /></query.QueryClientProvider>);
  try {
    await eventually(() => Boolean(grow));
    return await use(grow!);
  } finally {
    shown.unmount();
    await rest();
    client.clear();
  }
}

test('two fields and a choice that are added at the same moment are all there', async () => {
  const id = plants();
  asked.length = 0;
  const [height, light, option] = await growing((grow) => Promise.all([grow.field(id, { label: 'Height', type: 'number' }), grow.field(id, { label: 'Light', type: 'choice', options: ['sun'] }), grow.option(id, 'size', 'large')]));
  expect(fieldsOf(id)).toEqual([FIELDS[0]!, { ...FIELDS[1]!, options: ['small', 'Đỏ', 'large'] }, height, light]);
  expect([height, light, option]).toEqual([{ key: 'height', label: 'Height', type: 'number' }, { key: 'light', label: 'Light', type: 'choice', options: ['sun'] }, 'large']);
  expect(asked.filter((each) => each.startsWith('PATCH'))).toEqual([]);
});

test('two fields of one name get a key each, and two choices are both kept', async () => {
  const id = plants();
  await growing((grow) => Promise.all([grow.field(id, { label: 'Size', type: 'number' }), grow.field(id, { label: 'Size', type: 'text' }), grow.option(id, 'size', 'large'), grow.option(id, 'size', 'huge')]));
  expect(fieldsOf(id).map(({ key }) => key)).toEqual(['title', 'size', 'size_2', 'size_3']);
  expect(fieldsOf(id)[1]!.options).toEqual(['small', 'Đỏ', 'large', 'huge']);
});

test('a choice that reads the same is that choice, and nothing is written', async () => {
  const id = plants();
  const before = versions(id);
  const said = await growing(async (grow) => [await grow.option(id, 'size', ' SMALL '), await grow.option(id, 'size', 'đỏ'.normalize('NFD'))]);
  expect(said).toEqual(['small', 'Đỏ']);
  expect([fieldsOf(id), versions(id)]).toEqual([FIELDS, before]);
});

test('a field with the name of a removed one starts empty, also when a deleted record comes back', async () => {
  const id = plants([FIELDS[0]!, { key: 'height', label: 'Height', type: 'text' }]);
  const [kept, deleted] = lumen.store.createRecords(id, [{ title: 'Fern', height: 'very tall' }, { title: 'Moss', height: 'flat' }]);
  const version = (lumen.db.query('SELECT max(id) AS id FROM record_versions WHERE record_id = ?').get(deleted!.id) as { id: number }).id;
  lumen.store.updateFields(id, [FIELDS[0]!]);
  // Nothing in the dataset has a value under the old key now.
  lumen.store.deleteRecord(deleted!.id);
  lumen.store.deleteRecord(kept!.id);
  const { key } = await growing((grow) => grow.field(id, { label: 'Height', type: 'text' }));
  expect(key).toBe('height_2');
  const history = new HistoryStore(lumen.store);
  history.restore(deleted!.id, version);
  expect(lumen.store.getRecord(deleted!.id).data[key] ?? null).toBeNull();
});

test('built-in datasets, names that are missing and full lists are refused, and nothing changes', async () => {
  const id = plants();
  const full = plants([FIELDS[0]!, ...Array.from({ length: 29 }, (_, n): Field => ({ key: `f${n}`, label: `F${n}`, type: 'text' }))]);
  const many = plants([FIELDS[0]!, { key: 'size', label: 'Size', type: 'choice', options: Array.from({ length: 30 }, (_, n) => `size ${n}`) }]);
  const all = () => lumen.store.listCollections().map(({ id: one, fields }) => [one, fields]);
  const before = all();
  const text = { label: 'Zalo', type: 'text' } as const;
  await growing(async (grow) => {
    for (const { id: own } of lumen.store.listCollections().filter(({ name }) => name !== 'Plants')) expect([own, await code(grow.field(own, text))]).toEqual([own, 'cannot_edit_default']);
    expect(await code(grow.option('default-tasks', 'status', 'later'))).toBe('cannot_edit_default');
    expect(await code(grow.option(id, 'size', '  '))).toBe('invalid_name');
    expect(await code(grow.option(id, 'title', 'large'))).toBe('invalid_fields');
    expect(await code(grow.option(id, 'nothing', 'large'))).toBe('not_found');
    expect(await code(grow.option(many, 'size', 'one more'))).toBe('invalid_fields');
    expect(await code(grow.field(full, text))).toBe('invalid_fields');
    expect(await code(grow.field(id, { label: ' ', type: 'text' }))).toBe('invalid_fields');
    expect(await code(grow.field(id, { label: 'Light', type: 'choice' }))).toBe('invalid_fields');
    expect(await code(grow.field(id, { label: 'Pot', type: 'relation', target: 'nowhere' }))).toBe('not_found');
    expect(await code(grow.field('nowhere', text))).toBe('not_found');
  });
  expect(all()).toEqual(before);
});

test('only datasets of the person\'s own offer it', async () => {
  const { canGrow } = await import('../src/ui/lib/grow-dataset');
  expect(canGrow({ id: 'default-tasks', kind: 'dataset' })).toBe(false);
  expect(canGrow({ id: 'plants', kind: 'dataset' })).toBe(true);
});
