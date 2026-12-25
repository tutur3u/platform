import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { chmodSync, cpSync, mkdirSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openApp } from '../src/app';
import type { ErasePlan } from '../src/data/erase-types';
import { HistoryStore } from '../src/data/history';
import type { FoundFile } from '../src/mind/files';
import { newLook } from '../src/mind/files';
import type { RemovalPlan } from '../src/mind/import-removal';
import type { ImportReport } from '../src/mind/import-report';
import type { ImportRuns } from '../src/mind/import-runs';
import { againAt, type FileRow, movedGroups, readsAgain, setAside, timeOf, wasBefore } from '../src/mind/moved-files';
import type { Progress } from '../src/mind/sources';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';
import { zip } from './office-files';

setDefaultTimeout(30_000);

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const scan = (signal = new AbortController().signal, progress: Progress = () => {}) => app.mind.sources.scan(signal, progress);
const library = () => app.store.listRecords('mind-library', { limit: 5_000 }).records;
const where = () => library().map((record) => [record.data.path, record.data.title]).sort();
const at = (path: string) => library().find((record) => record.data.path === path)!;
const rows = (id: string) => app.store.db.query('SELECT path, state, reason FROM mind_files WHERE source_id = ? ORDER BY path').all(id) as { path: string; state: string; reason: string | null }[];
const events = (id: string) => app.store.db.query('SELECT kind, count, detail FROM mind_events WHERE source_id = ? ORDER BY id').all(id) as { kind: string; count: number; detail: string | null }[];

async function connect(name: string, content: Record<string, string>) {
  const root = join(realpathSync(files.home), name);
  mkdirSync(root);
  for (const [path, text] of Object.entries(content)) put(root, path, text);
  const { added } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [root] });
  await scan();
  return { root, id: added[0]! };
}
const put = (root: string, path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
const move = (root: string, from: string, to: string) => { mkdirSync(dirname(join(root, to)), { recursive: true }); renameSync(join(root, from), join(root, to)); };

test('a renamed file keeps its record with its links and facts, and the look says so', async () => {
  const [lena] = app.store.createRecords('default-contacts', [{ name: 'Lena Ortiz' }]);
  const { root, id } = await connect('Harbour', { 'plan_a.md': 'The quay opens in spring.', 'other.md': 'See [[plan a]].' });
  const { id: record, createdAt } = at('plan_a.md');
  await call('POST', '/api/relationships', { sourceId: record, targetId: lena!.id, label: 'about' });
  app.store.db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES ('fact', ?, 'Colour', 'Blue', 1, 'current', 'user', 1)").run(record);
  const links = () => app.store.db.query('SELECT source_id, target_id FROM links WHERE target_id = ?').all(record);
  expect(links()).toHaveLength(1);
  const before = events(id).length;
  // Two looks within a second are shown as one.
  app.store.db.query('UPDATE mind_events SET ts = ts - 60000').run();

  move(root, 'plan_a.md', 'Plans/plan_b.md');
  await scan();
  expect(where()).toEqual([['Plans/plan_b.md', 'plan b'], ['other.md', 'other']]);
  expect(at('Plans/plan_b.md')).toMatchObject({ id: record, createdAt });
  expect(app.store.db.query("SELECT target_id FROM record_relationships WHERE source_id = ? AND status = 'active'").all(record)).toEqual([{ target_id: lena!.id }]);
  expect(app.store.db.query('SELECT record_id FROM facts').all()).toEqual([{ record_id: record }]);
  // What another file calls it by its old name still leads there.
  expect(links()).toHaveLength(1);
  expect(rows(id)).toEqual([{ path: 'Plans/plan_b.md', state: 'done', reason: null }, { path: 'other.md', state: 'done', reason: null }]);
  expect(events(id).slice(before)).toEqual([{ kind: 'updated', count: 1, detail: 'moved' }]);
  expect((await call<ImportRuns>('GET', `/api/mind/sources/${id}/runs`)).runs[0]).toMatchObject({ moved: 1, added: 0, updated: 0, missing: 0 });
  // Nothing is left to do, and it can move back.
  expect(await scan()).toMatchObject({ read: 0 });
  move(root, 'Plans/plan_b.md', 'plan_a.md');
  await scan();
  expect(at('plan_a.md').id).toBe(record);
});

test('a renamed folder takes all its files along, also those of one size', async () => {
  const names = Array.from({ length: 30 }, (_, i) => `note-${String(i).padStart(2, '0')}.md`);
  const { root, id } = await connect('Harbour', Object.fromEntries(names.map((name, i) => [`old/${name}`, `Note ${String(i).padStart(2, '0')} of the harbour.`])));
  const ids = new Map(library().map((record) => [String(record.data.path).slice(4), record.id]));
  move(root, 'old', 'new');
  put(root, 'fresh.md', 'Something new.');
  await scan();
  expect(library()).toHaveLength(31);
  for (const name of names) expect(at(`new/${name}`).id).toBe(ids.get(name)!);
  expect(events(id).slice(-2)).toEqual([{ kind: 'added', count: 1, detail: null }, { kind: 'updated', count: 30, detail: 'moved' }]);
  expect((await call<ImportReport>('GET', `/api/mind/sources/${id}/report`)).files).toMatchObject({ done: 31, missing: 0, waiting: 0 });
});

test('what the person wrote in the record stays, and a deleted one does not come along', async () => {
  const { root } = await connect('Harbour', { 'a.md': 'First.', 'b.md': 'Second one.', 'c.md': 'The third one.' });
  const [a, b, c] = ['a.md', 'b.md', 'c.md'].map(at);
  await call('PUT', `/api/records/${a!.id}`, { data: { ...a!.data, title: 'My title' } });
  await call('PUT', `/api/records/${b!.id}`, { data: { ...b!.data, text: 'My own words.' } });
  app.store.deleteRecord(c!.id);
  for (const [from, to] of [['a', 'one'], ['b', 'two'], ['c', 'three']]) move(root, `${from}.md`, `in/${to}.md`);
  await scan();
  expect(at('in/one.md')).toMatchObject({ id: a!.id, data: { title: 'My title', text: 'First.' } });
  expect(at('in/two.md')).toMatchObject({ id: b!.id, data: { title: 'two', text: 'My own words.' } });
  expect(at('in/three.md').id).not.toBe(c!.id);
  // The file changes later, and the person's words still stay.
  put(root, 'in/two.md', 'Second one, changed.');
  await scan();
  expect(at('in/two.md').data.text).toBe('My own words.');
});

test('where there is any doubt, a file is a new one as before', async () => {
  const long = `${'word '.repeat(5_000)}first`;
  const { root, id } = await connect('Harbour', { 'one/same.md': 'The same words.', 'two/same.md': 'The same words.', 'single.md': 'Only once here.', 'changed.md': 'Will be changed.', 'long.md': long });
  const before = new Map(library().map((record) => [record.data.path, record.id]));
  // Two that are gone and one that is new, one that is gone and two that are new, other content, and a long one with another end.
  move(root, 'one/same.md', 'three/same.md');
  rmSync(join(root, 'two/same.md'));
  move(root, 'single.md', 'first.md');
  put(root, 'second.md', 'Only once here.');
  rmSync(join(root, 'changed.md'));
  put(root, 'edited.md', 'Will be CHANGED.');
  rmSync(join(root, 'long.md'));
  put(root, 'huge.md', `${'word '.repeat(5_000)}other`);
  utimesSync(join(root, 'huge.md'), 1, 1);
  await scan();
  const known = new Set(before.values());
  for (const path of ['three/same.md', 'first.md', 'second.md', 'edited.md', 'huge.md']) expect(known.has(at(path).id)).toBe(false);
  for (const [path, record] of before) expect(at(String(path)).id).toBe(record);
  expect(rows(id).filter(({ state }) => state === 'missing')).toHaveLength(5);
  expect(events(id).some(({ detail }) => detail === 'moved')).toBe(false);
});

test('a long file that only moved is the same one', async () => {
  const { root, id } = await connect('Harbour', { 'long.md': 'word '.repeat(5_000) });
  utimesSync(join(root, 'long.md'), new Date(1_790_000_000_123), new Date(1_790_000_000_123));
  await scan();
  const { id: record } = at('long.md');
  move(root, 'long.md', 'report.md');
  await scan();
  expect(at('report.md').id).toBe(record);
  expect(rows(id)).toEqual([{ path: 'report.md', state: 'done', reason: 'mind_long:24999' }]);
});

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('nothing is matched while a part of the folder is closed or the folder is away', async () => {
  const { root, id } = await connect('Harbour', { 'closed/a.md': 'In the closed one.', 'b.md': 'Beside it, once.' });
  const b = at('b.md').id;
  chmodSync(join(root, 'closed'), 0);
  move(root, 'b.md', 'c.md');
  try { await scan(); } finally { chmodSync(join(root, 'closed'), 0o755); }
  expect(at('c.md').id).not.toBe(b);
  const a = at('closed/a.md').id;
  move(root, 'closed/a.md', 'open/a.md');
  renameSync(root, `${root}-away`);
  await scan();
  expect(rows(id).find(({ path }) => path === 'closed/a.md')!.state).toBe('done');
  renameSync(`${root}-away`, root);
  await scan();
  expect(at('open/a.md').id).toBe(a);
});

test('a look that did not see everything matches nothing', () => {
  const row: FileRow = { path: 'a.md', size: 5, mtime: 1, text_hash: 'x', record_id: 'r', state: 'done', reason: null, updated_at: 1 };
  const file = (path: string, size = 5): FoundFile => ({ path, size, mtime: 1, read: async () => Buffer.alloc(0) });
  const added = [file('b.md'), file('c.md', 9)];
  const groups = (look = newLook(), truncated = false, all = added, known = [row], opened = all) => movedGroups(look, truncated, new Map(known.map((one) => [one.path, one])), all, opened).groups.size;
  expect(groups()).toBe(1);
  expect(groups({ ...newLook(), locked: ['x'] })).toBe(0);
  expect(groups({ ...newLook(), deep: ['x'] })).toBe(0);
  expect(groups({ ...newLook(), changing: true })).toBe(0);
  expect(groups(newLook(), true)).toBe(0);
  expect(groups(newLook(), false, Array.from({ length: 51 }, (_, i) => file(`${i}.md`)))).toBe(0);
  // A second new file of that size stays closed because of its name.
  const closed = [...added, file('password.txt')];
  expect(groups(newLook(), false, closed, [row], added)).toBe(0);
  for (const other of [{ ...row, record_id: null }, { ...row, text_hash: null }, { ...row, state: 'skipped' as const }, { ...row, reason: 'data_size' }, { ...row, reason: 'mind_edited' }]) expect(groups(newLook(), false, added, [other])).toBe(0);
});

test('one file is another only when everything about them is the same and there is no third', () => {
  const row: FileRow = { path: 'a.md', size: 5, mtime: 1, text_hash: 'x', record_id: 'r', state: 'done', reason: null, updated_at: 1 };
  const file: FoundFile = { path: 'b.md', size: 5, mtime: 1, read: async () => Buffer.alloc(0) };
  const held = { file, textHash: 'x', reason: null as string | null, exact: true };
  const same = { added: [file], gone: [row], here: [] as FileRow[] };
  const other = { ...held, textHash: 'y' };
  expect(wasBefore(held, [held], same)).toBe(row);
  expect(wasBefore(held, [held, other], { ...same, added: [file, file], gone: [row, { ...row, path: 'd.md', text_hash: 'y' }] })).toBe(row);
  // Two new ones alike, and one that could not be read.
  expect(wasBefore(held, [held, { ...held }], { ...same, added: [file, file] })).toBeNull();
  expect(wasBefore(held, [held], { ...same, added: [file, file] })).toBeNull();
  // A copy that is still there, and others that are gone and are the same or may be.
  expect(wasBefore(held, [held], { ...same, here: [{ ...row, path: 'd.md' }] })).toBeNull();
  for (const change of [{}, { text_hash: null }, { text_hash: 'y', reason: 'mind_edited' }, { state: 'skipped' as const, reason: 'mind_deleted' }]) expect(wasBefore(held, [held], { ...same, gone: [row, { ...row, path: 'd.md', ...change }] })).toBeNull();
  // Not all of the file is in its text: then a time in whole seconds says too little.
  const at = (mtime: number) => { const one = { ...held, exact: false, file: { ...file, mtime } }; return wasBefore(one, [one], { ...same, gone: [{ ...row, mtime }] }); };
  expect(at(1_790_000_000_123)?.path).toBe('a.md');
  expect(at(1_790_000_000_000)).toBeNull();
  // Another time, and another length of a long file.
  expect(wasBefore(held, [held], { ...same, gone: [{ ...row, mtime: 2 }] })).toBeNull();
  expect(wasBefore({ ...held, reason: 'mind_long:9' }, [held], { ...same, gone: [{ ...row, reason: 'mind_long:8' }] })).toBeNull();
  // A length that nobody knows, or that an earlier version took from what it had read, says nothing against it. All of a file is never the beginning of one.
  const cut = (before: string | null, now: string | null) => { const one = { ...held, reason: now }; return wasBefore(one, [one], { ...same, gone: [{ ...row, reason: before }] })?.path; };
  for (const [before, now] of [['mind_long:400000', 'mind_long:1048576'], ['mind_long:85000', 'mind_long:0'], ['mind_long:0', 'mind_long:85000'], ['mind_long', 'mind_long:85000']] as const) expect(cut(before, now)).toBe('a.md');
  for (const [before, now] of [['mind_long:85000', 'mind_long:85001'], [null, 'mind_long:0'], ['mind_long:400000', null]] as const) expect(cut(before, now)).toBeUndefined();
  // Known by the text without the scanned pages that are read now. The same text in a second file says too little.
  const more = { ...held, textHash: 'more', reason: 'mind_long:9', plain: { textHash: 'x', reason: null } };
  expect(wasBefore(more, [more], same)).toBe(row);
  expect(wasBefore(more, [more], { ...same, gone: [{ ...row, reason: 'mind_long:9' }] })).toBeNull();
  expect(wasBefore(more, [more], { ...same, here: [{ ...row, path: 'd.md' }] })).toBeNull();
  expect(wasBefore(more, [more, { ...more, textHash: 'other' }], { ...same, added: [file, file] })).toBeNull();
});

test('a file that is read once more keeps its time, also one from before 1970 or without a time', () => {
  for (const time of [1_790_000_000_123, 0, -400_000_000_877, -1]) expect([timeOf(time), timeOf(againAt(time)), readsAgain(againAt(time)), readsAgain(time)]).toEqual([time, time, true, time === -1]);
});

test('a file written anew, a copy that is still there and one that cannot be read are never matched', async () => {
  const { root, id } = await connect('Harbour', { 'keep.md': 'Kept twice.', 'gone.md': 'Kept twice.', 'one.md': 'Said only once.', 'time.md': 'Written at noon.' });
  const before = new Set(library().map((record) => record.id));
  move(root, 'gone.md', 'copy.md');
  move(root, 'one.md', 'two.md');
  // As long as the other, and it cannot be read.
  writeFileSync(join(root, 'broken.pdf'), Buffer.alloc('Said only once.'.length, 1));
  // The text is the same, but the file was written anew.
  move(root, 'time.md', 'later.md');
  utimesSync(join(root, 'later.md'), 1, 1);
  await scan();
  for (const path of ['copy.md', 'two.md', 'later.md']) expect(before.has(at(path).id)).toBe(false);
  expect(rows(id).filter(({ state }) => state === 'missing')).toHaveLength(3);
});

test('undo takes a moved file along and puts it back at its new place', async () => {
  const { root, id } = await connect('Harbour', { 'a.md': 'First.', 'b.md': 'Second one.' });
  const { id: record } = at('a.md');
  move(root, 'a.md', 'in/plan.md');
  await scan();
  const seen = await call<RemovalPlan>('GET', `/api/mind/sources/${id}/removal`);
  expect(seen).toMatchObject({ deleted: 2, kept: 0 });
  await call('POST', `/api/mind/sources/${id}/undo`, { seen: seen.token });
  await app.mind.sources.returning.settled(id);
  expect(library()).toEqual([]);
  // It moves once more while the import is undone.
  move(root, 'in/plan.md', 'last_one.md');
  await scan();
  await call('POST', `/api/mind/sources/${id}/put-back`, {});
  if (app.mind.sources.returning.has(id)) await app.mind.sources.putBack(id);
  await scan();
  expect(where()).toEqual([['b.md', 'b'], ['last_one.md', 'last one']]);
  expect(at('last_one.md').id).toBe(record);
});

test('a look that ends early leaves everything as it was, and the next one finds the moved files', async () => {
  const { root, id } = await connect('Harbour', { 'old/a.md': 'Words A.', 'old/b.md': 'Words B.', 'old/c.md': 'Words C.' });
  const [ids, before] = [library().map((record) => record.id).sort(), rows(id)];
  move(root, 'old', 'new');
  const stop = new AbortController();
  await scan(stop.signal, (_, index) => { if (index === 2) stop.abort(); }).catch(() => {});
  expect(rows(id)).toEqual(before);
  await scan();
  expect(library().map((record) => record.id).sort()).toEqual(ids);
  expect(where()).toEqual([['new/a.md', 'a'], ['new/b.md', 'b'], ['new/c.md', 'c']]);
});

test('a record deleted for good takes the earlier names of its file along, and that files were moved stays', async () => {
  const { root, id } = await connect('Harbour', { 'Divorce Lena Ortiz.md': 'Words of one file.', 'other.md': 'Another one here.' });
  const { id: record } = at('Divorce Lena Ortiz.md');
  const away = join(realpathSync(files.home), 'aside.md');
  renameSync(join(root, 'Divorce Lena Ortiz.md'), away);
  await scan();
  expect(events(id).at(-1)).toEqual({ kind: 'missing', count: 1, detail: 'Divorce Lena Ortiz.md' });
  // It is back in its place, and the entry still names it.
  renameSync(away, join(root, 'Divorce Lena Ortiz.md'));
  await scan();
  expect(at('Divorce Lena Ortiz.md').id).toBe(record);
  move(root, 'Divorce Lena Ortiz.md', 'b.md');
  await scan();
  expect(at('b.md').id).toBe(record);
  // The entry that is counted here belongs to another file and keeps its name.
  rmSync(join(root, 'other.md'));
  await scan();
  await call('POST', `/api/records/${record}/erase`, { token: (await call<ErasePlan>('GET', `/api/records/${record}/erase`)).token, confirm: true });
  for (const { name } of app.store.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]) {
    expect(JSON.stringify(app.store.db.query(`SELECT * FROM "${name}"`).all())).not.toContain('Lena Ortiz');
  }
  expect(events(id).filter(({ kind, detail }) => kind === 'missing' || detail === 'moved')).toEqual([{ kind: 'missing', count: 1, detail: null }, { kind: 'updated', count: 1, detail: 'moved' }, { kind: 'missing', count: 1, detail: 'other.md' }]);
});

test('a fresh copy of a template does not take over the record of an earlier copy that is gone', async () => {
  const template = join(realpathSync(files.home), 'intake.md');
  writeFileSync(template, 'Name:\nBorn:\nNotes:');
  utimesSync(template, new Date(1_790_000_000_123), new Date(1_790_000_000_123));
  const { root, id } = await connect('Harbour', { 'other.md': 'Another one here.' });
  const copy = (folder: string) => { mkdirSync(join(root, folder)); cpSync(template, join(root, folder, 'intake.md'), { preserveTimestamps: true }); };
  copy('Lena Ortiz');
  await scan();
  const lena = at('Lena Ortiz/intake.md');
  await call('PUT', `/api/records/${lena.id}`, { data: { ...lena.data, topics: 'Lena owes 300' } });
  rmSync(join(root, 'Lena Ortiz'), { recursive: true });
  await scan();
  expect(rows(id).find(({ path }) => path === 'Lena Ortiz/intake.md')!.state).toBe('missing');
  copy('Minh Tran');
  await scan();
  expect(at('Minh Tran/intake.md').id).not.toBe(lena.id);
  expect(at('Minh Tran/intake.md').data.topics).not.toBe('Lena owes 300');
  expect(at('Lena Ortiz/intake.md').data.topics).toBe('Lena owes 300');
  // The earlier copy still makes it doubtful which one a file was.
  move(root, 'Minh Tran/intake.md', 'Hoa Le/intake.md');
  await scan();
  expect(at('Hoa Le/intake.md').id).not.toBe(at('Minh Tran/intake.md').id);
});

test('the record names the new place also after a version that a move wrote was brought back', async () => {
  const { root } = await connect('Harbour', { 'plan.md': 'First.' });
  const { id: record } = at('plan.md');
  const now = () => { const { title, path } = library().find(({ id }) => id === record)!.data; return [title, path]; };
  const history = new HistoryStore(app.store);
  move(root, 'plan.md', 'A/budget.md');
  await scan();
  const budget = history.latest(record)!.id;
  move(root, 'A/budget.md', 'B/costs.md');
  await scan();
  history.restore(record, budget, false, history.latest(record)!.id);
  expect(now()).toEqual(['budget', 'A/budget.md']);
  for (const [from, to, title] of [['B/costs.md', 'C/total.md', 'total'], ['C/total.md', 'D/last.md', 'last']] as const) {
    move(root, from, to);
    await scan();
    expect(now()).toEqual([title, to]);
  }
});

test('a title or path that the person typed stays, also when the file had that name before', async () => {
  const { root } = await connect('Harbour', { 'plan.md': 'First.' });
  const { id: record } = at('plan.md');
  const now = () => library().find(({ id }) => id === record)!.data;
  const type = (more: object) => call('PUT', `/api/records/${record}`, { data: { ...now(), ...more } });
  const history = new HistoryStore(app.store);
  move(root, 'plan.md', 'budget.md');
  await scan();
  await type({ title: 'plan', path: 'plan.md' });
  const typed = history.latest(record)!.id;
  move(root, 'budget.md', 'archive/budget.md');
  await scan();
  expect(now()).toMatchObject({ title: 'plan', path: 'plan.md' });
  // The same when a version with what the person typed is brought back.
  await type({ title: 'Other', path: 'Shelf' });
  history.restore(record, typed, false, history.latest(record)!.id);
  move(root, 'archive/budget.md', 'costs.md');
  await scan();
  expect(now()).toMatchObject({ title: 'plan', path: 'plan.md' });
});

test('in a zip nothing is matched, as its times say too little', async () => {
  const path = join(realpathSync(files.home), 'pack.zip');
  const long = 'word '.repeat(5_000);
  const key = (sign: string) => `Client.\napi-key=Zx81Qp0vLm29Tt7RkYb4Hn6WcJd3Fg5${sign}`;
  writeFileSync(path, zip({ 'client one.md': key('a'), 'jan.md': `${long}January`, 'plain.md': 'The same words.' }));
  const { added } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [path] });
  await scan();
  const before = new Map(library().map((record) => [record.data.path, record.id]));
  writeFileSync(path, zip({ 'client two.md': key('b'), 'feb.md': `${long}Februar`, 'other.md': 'The same words.' }));
  await scan();
  expect(library()).toHaveLength(6);
  expect(at('client two.md').data.text).toContain('[redacted]');
  for (const [name, record] of before) expect(at(String(name)).id).toBe(record);
  expect(rows(added[0]!).filter(({ state }) => state === 'missing')).toHaveLength(3);
});

test('files from an unpacked zip that differ in a key or their end are not taken for one another', async () => {
  // Put together here, so that no search for keys takes it for a real one.
  const invented = ['Zx81Qp0v', 'Lm29Tt7R', 'kYb4Hn6W', 'cJd3Fg5'].join('');
  const { root } = await connect('Harbour', { 'client one.md': `api-key=${invented}a`, 'jan.md': `${'word '.repeat(5_000)}January` });
  for (const name of ['client one.md', 'jan.md']) utimesSync(join(root, name), 1_000, 1_000);
  await scan();
  const before = new Set(library().map((record) => record.id));
  for (const name of ['client one.md', 'jan.md']) rmSync(join(root, name));
  put(root, 'client two.md', `api-key=${invented}b`);
  put(root, 'feb.md', `${'word '.repeat(5_000)}Februar`);
  for (const name of ['client two.md', 'feb.md']) utimesSync(join(root, name), 1_000, 1_000);
  await scan();
  expect(at('client two.md').data.text).toBe(at('client one.md').data.text!);
  for (const name of ['client two.md', 'feb.md']) expect(before.has(at(name).id)).toBe(false);
});

test('a file set aside under a longer name leaves the record to the one that goes on', async () => {
  for (const [from, to] of [['a.md', 'a backup.md'], ['plan.md', 'old-plan.md'], ['My plan.md', 'copy of my_plan 2.md'], ['a.md', 'a~.md'], ['2026.md', 'x/2026 (1).md']]) expect(setAside(from!, to!)).toBe(true);
  for (const [from, to] of [['a.md', 'x/a.md'], ['a.md', 'A.txt'], ['a.md', 'harbour.md'], ['a backup.md', 'a.md'], ['Kế hoạch.md'.normalize('NFC'), 'Kế hoạch.md'.normalize('NFD')]]) expect(setAside(from!, to!)).toBe(false);
  const { root } = await connect('Harbour', { 'a.md': 'The first words.' });
  const { id: record, data: old } = at('a.md');
  await call('PUT', `/api/records/${record}`, { data: { ...old, topics: 'mine' } });
  move(root, 'a.md', 'a backup.md');
  await scan();
  expect(at('a.md').id).toBe(record);
  put(root, 'a.md', 'The first words, and more.');
  await scan();
  expect(at('a.md')).toMatchObject({ id: record, data: { topics: 'mine', text: 'The first words, and more.' } });
  expect(at('a backup.md').id).not.toBe(record);
});

test('the record names the new place also after a name with a space in front or an older version of the record', async () => {
  const { root } = await connect('Harbour', { ' lead_a.md': 'First.', 'one.md': 'Second one.', 'mine.md': 'The third one.' });
  const [first, second, third] = ['lead_a.md', 'one.md', 'mine.md'].map((path) => at(path).id) as [string, string, string];
  await call('PUT', `/api/records/${third}`, { data: { ...at('mine.md').data, path: 'My shelf' } });
  move(root, ' lead_a.md', 'next.md');
  move(root, 'one.md', 'two.md');
  move(root, 'mine.md', 'yours.md');
  await scan();
  expect(at('next.md')).toMatchObject({ id: first, data: { title: 'next' } });
  // What the person wrote there stays.
  expect(library().find(({ id }) => id === third)!.data).toMatchObject({ path: 'My shelf', title: 'yours' });
  const history = new HistoryStore(app.store);
  const { id: version } = app.store.db.query('SELECT min(id) AS id FROM record_versions WHERE record_id = ?').get(second) as { id: number };
  history.restore(second, version, false, history.latest(second)!.id);
  expect(at('one.md').id).toBe(second);
  move(root, 'two.md', 'three.md');
  await scan();
  expect(at('three.md')).toMatchObject({ id: second, data: { title: 'three' } });
});

test('a move from one connected folder to another is not followed', async () => {
  const [one, two] = [await connect('One', { 'a.md': 'First.', 'stays.md': 'The third one.' }), await connect('Two', { 'b.md': 'Second one.' })];
  const { id: record } = at('a.md');
  renameSync(join(one.root, 'a.md'), join(two.root, 'moved.md'));
  await scan();
  expect(at('a.md').id).toBe(record);
  expect(at('moved.md').id).not.toBe(record);
  expect(rows(one.id)).toEqual([{ path: 'a.md', state: 'missing', reason: null }, { path: 'stays.md', state: 'done', reason: null }]);
});

test('a text that becomes a table gets the topics of a table, unless the person typed them, and stays as it was read', async () => {
  const table = 'Harbour,Crane\nquay quay,rope rope\nquay,rope';
  const { root, id } = await connect('Harbour', { 'a.txt': table, 'b.txt': `${table}s` });
  const typed = at('b.txt').id;
  await call('PUT', `/api/records/${typed}`, { data: { ...at('b.txt').data, topics: 'mine' } });
  expect(at('a.txt').data.topics).not.toBe('Harbour, Crane');
  app.store.db.query('UPDATE mind_files SET updated_at = 5').run();
  move(root, 'a.txt', 'a.csv');
  move(root, 'b.txt', 'b.csv');
  await scan();
  expect(at('a.csv').data.topics).toBe('Harbour, Crane');
  expect(at('b.csv')).toMatchObject({ id: typed, data: { topics: 'mine' } });
  expect(app.store.db.query('SELECT DISTINCT updated_at AS at FROM mind_files').all()).toEqual([{ at: 5 }]);
  // Untouched, so undo takes it, and the topics still follow the file.
  expect(await call<RemovalPlan>('GET', `/api/mind/sources/${id}/removal`)).toMatchObject({ deleted: 1, kept: 1 });
  put(root, 'a.csv', 'Bridge,Anchor\n1,2');
  await scan();
  expect(at('a.csv').data.topics).toBe('Bridge, Anchor');
});
