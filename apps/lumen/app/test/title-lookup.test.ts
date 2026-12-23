import { afterEach, expect, spyOn, test } from 'bun:test';
import { openApp } from '../src/app';
import { exportData, importData } from '../src/domain/data-transfer';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

const fields = [
  { key: 'name', label: 'Name', type: 'text' as const },
  { key: 'about', label: 'About', type: 'longtext' as const },
  { key: 'tag', label: 'Tag', type: 'text' as const },
];
/** Titles that are easy to confuse: accents joined and apart, capitals, repeated, numbers, and signs that mean something to LIKE. */
const NAMES = ['Đà Nẵng', 'đà nẵng', 'Đà Nẵng'.normalize('NFD'), 'ĐÀ NẴNG', 'Da Nang', 'Plan', 'plan', 'PLAN', ' Plan', 'İzmir', 'izmir', 'i̇zmir',
  '\u212Aelvin', 'kelvin', 'Straße', 'STRASSE', '100%', '100x', 'a_b', 'aXb', 'back\\slash', '5', 5, 5.5, '5.5', true, '', 'Huế', 'Huê', 'Hue', 'Σίσυφος', 'σίσυφοσ', 'line\ttab', 'naïve 100%'];

/** The same steps on a new app, with the lookup or with a search of the file for every link. */
function run(seed: number, memory: boolean) {
  const home = temporaryHome();
  const app = openApp(home.home, { keychain: memoryKeychain() });
  cleanups.push(() => { app.db.close(); home.cleanup(); });
  const { store } = app;
  if (!memory) store.links.adding = (work) => work();
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const name = () => NAMES[random(NAMES.length)]!;
  // Both runs give the same ids. Their order is not that of creation, because it decides between collections.
  const ids = spyOn(crypto, 'randomUUID').mockImplementation(() => `${random(1e6)}-${random(1e6)}-${random(1e6)}-${random(1e6)}-0`);
  cleanups.push(() => ids.mockRestore());
  let made = 0;
  const rows = (n: number) => Array.from({ length: n }, () => ({
    // Some are met by a link before a record has the title.
    name: random(4) ? name() : `Later ${random(40)}`, tag: String(made++),
    about: Array.from({ length: 3 }, () => `[[${random(3) ? String(name()).trim() || 'Plan' : `Later ${random(40)}`}]]`).join(' and '),
  }));
  const add = (collection: string, n: number) => {
    const data = rows(n);
    const ids = data.map((row) => `r-${row.tag}`);
    // Few different moments, so many records share one and the order has to decide.
    store.importRecords(collection, data as never, ids, undefined, data.map(() => 1_000 + random(5)));
    return ids;
  };
  const [one, two, gone] = ['One', 'Two', 'Gone'].map((label) => store.createCollection({ name: label, fields, id: crypto.randomUUID() }).id) as [string, string, string];
  const first = [...add(two, 60), ...add(one, 60), ...add(gone, 30)];
  store.deleteCollection(gone);
  for (let i = 0; i < 15; i++) store.deleteRecords([first[random(120)]!]);
  for (let i = 0; i < 15; i++) {
    const id = first[random(120)]!;
    if (store.db.query('SELECT 1 FROM records WHERE id = ? AND deleted = 0').get(id)) store.updateRecord(id, { name: `Renamed ${String(name())}`, tag: id.slice(2), about: '[[Plan]]' });
  }
  add(one, 120);
  add(two, 120);
  // Changes in the middle of one import.
  store.db.transaction(() => store.links.adding(() => {
    const ids = add(one, 40);
    store.updateRecord(ids[2]!, { ...store.getRecord(ids[2]!).data, about: '[[Huế]] and [[Plan]]' });
    store.updateRecord(ids[3]!, { name: 'Huế', tag: ids[3]!.slice(2), about: '' });
    add(two, 40);
    store.deleteRecord(ids[5]!);
    add(one, 40);
  }))();
  importData(store, exportData(store).content, 'add');
  return store.db.query('SELECT source_id, field, label, target_id FROM links ORDER BY 1, 2, 3').all() as { label: string; target_id: string | null }[];
}

test('links of imported records name the same records with titles kept in memory as with a search of the file', () => {
  for (const seed of [1, 22, 333]) {
    const kept = run(seed, true);
    expect(kept.filter((link) => link.target_id).length).toBeGreaterThan(500);
    expect(kept.some((link) => !link.target_id)).toBe(true);
    expect(kept).toEqual(run(seed, false));
  }
}, 60_000);

test('the titles are dropped when an import ends, also when it fails', () => {
  const home = temporaryHome();
  const { store, db } = openApp(home.home, { keychain: memoryKeychain() });
  cleanups.push(() => { db.close(); home.cleanup(); });
  const { id } = store.createCollection({ name: 'One', fields });
  const rows = Array.from({ length: 30 }, (_, i) => ({ name: `Lost ${i}`, about: `[[Lost ${i - 1}]]` }));
  expect(() => store.importRecords(id, rows, rows.map((_, i) => (i === 29 ? 'same-0' : `same-${i}`)))).toThrow();
  const [record] = store.createRecords(id, [{ name: 'After', about: '[[Lost 3]]' }], 'user');
  expect(store.links.links(record!.id).outgoing[0]!.record).toBeNull();
  const [found] = store.createRecords(id, [{ name: 'Lost 3' }], 'user');
  expect(store.links.links(record!.id).outgoing[0]!.record!.id).toBe(found!.id);
});
