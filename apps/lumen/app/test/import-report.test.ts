import { afterEach, beforeEach, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { ImportOutcome } from '../src/mind/import-outcome';
import type { ImportRuns } from '../src/mind/import-runs';
import type { FileQuery, ImportFiles, ImportReport, SourceRecords } from '../src/mind/import-report';
import { FILE_KINDS, kindOf } from '../src/mind/import-states';
import type { Progress } from '../src/mind/sources';
import type { Source } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { flowLayout } from '../src/ui/lib/flow-layout';
import { parseImport } from '../src/ui/routes/explorer/search';
import { memoryKeychain, temporaryHome } from './helpers';
import { zip } from './office-files';

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
const open = () => openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); app = open(); });
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const report = (id: string) => call<ImportReport>('GET', `/api/mind/sources/${id}/report`);
const found = (id: string, query: FileQuery = {}) => call<ImportFiles>('GET', `/api/mind/sources/${id}/found?${new URLSearchParams(query as Record<string, string>)}`);
const scan = (progress: Progress = () => {}, signal = new AbortController().signal) => app.mind.sources.scan(signal, progress);
const activity = (id: string) => Object.fromEntries((app.store.db.query('SELECT kind, sum(count) AS n FROM mind_events WHERE source_id = ? GROUP BY kind').all(id) as { kind: string; n: number }[]).map(({ kind, n }) => [kind, n]));

/** A folder with these files, connected. Names that end in a slash are empty folders. */
async function connect(name: string, content: Record<string, string>) {
  const root = join(realpathSync(files.home), name);
  mkdirSync(root);
  for (const [path, text] of Object.entries(content)) {
    if (path.endsWith('/')) { mkdirSync(join(root, path), { recursive: true }); continue; }
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const { sources, added } = await call<{ sources: Source[]; added: string[] }>('POST', '/api/mind/sources', { paths: [root] });
  expect(added).toHaveLength(1);
  return { root, id: added[0]!, source: sources.find((item) => item.id === added[0])! };
}
const notes = (count: number, folder = '') => Object.fromEntries(Array.from({ length: count }, (_, i) => [`${folder}note-${String(i).padStart(3, '0')}.md`, `Harbour note number ${i}.`]));

test('every file and folder is counted once, also those that are passed over', async () => {
  const deep = `${Array.from({ length: 26 }, (_, i) => `d${i}`).join('/')}/`;
  const { root, id } = await connect('Harbour', {
    'plan.md': 'The harbour opens in spring.', 'empty.md': '', 'sound.mp3': 'x', 'thing.xyz': 'x', 'broken.docx': 'not a document',
    'work/one.md': 'One.', 'work/more/two.md': 'Two.', 'work/more/empty/': '',
    '.hidden.md': 'x', 'server.pem': 'x', 'node_modules/a/b.md': 'x', '.git/config': 'x', [deep]: '',
  });
  await scan();
  const seen = await report(id);
  expect(seen.look).toMatchObject({
    complete: true, folders: 1 + 3 + 24, files: 8, over: 0, hidden: 1, links: 0,
    own: { n: 2, names: ['.git', 'node_modules'] }, locked: { n: 0 }, deep: { n: 1 },
  });
  expect(seen.files).toEqual({ done: 3, skipped: 3, failed: 1, missing: 0, unneeded: 1, cut: 0, waiting: 0 });
  expect(seen.files.done + seen.files.skipped + seen.files.failed + seen.files.unneeded).toBe(seen.look!.files);
  expect(seen.records).toBe(3);
  expect(Object.fromEntries(seen.reasons.map((item) => [item.reason, item.state]))).toEqual({
    data_file_invalid: 'failed', data_file_format: 'skipped', data_media_needs_setup: 'skipped', mind_secret: 'skipped',
  });
  expect(seen.folders).toEqual([
    { name: '.', done: 1, skipped: 3, failed: 1, waiting: 0 }, { name: 'work', done: 2, skipped: 0, failed: 0, waiting: 0 },
  ]);
  expect(seen.state).toBe('idle');
  expect(seen.latest).toHaveLength(3);
  // A file that usually holds a key is only listed by name, so the person can let Lumen read it.
  expect((await found(id, { reason: 'mind_secret' })).files).toEqual([{ path: 'server.pem', state: 'skipped', cut: false, reason: 'mind_secret', record: null, secret: 'closed' }]);
  // After a new start Lumen has not looked yet, and says so instead of guessing.
  app.close(); app = open();
  expect(await report(id)).toMatchObject({ look: null, readAt: null, files: { done: 3, waiting: null }, folders: [{ name: '.', waiting: null }, { name: 'work', waiting: null }] });
  rmSync(root, { recursive: true });
});

test('while files are read, the numbers add up at every file, and the next source waits its turn', async () => {
  const first = await connect('First', notes(6));
  // Sources are read in the order they were connected.
  app.store.db.query('UPDATE mind_sources SET created_at = 1 WHERE id = ?').run(first.id);
  const second = await connect('Second', notes(2));
  const steps: Promise<[ImportReport, ImportReport]>[] = [];
  await scan((current) => { if (current.startsWith('First')) steps.push(Promise.all([report(first.id), report(second.id)])); });
  const seen = await Promise.all(steps);
  expect(seen).toHaveLength(6);
  for (const [one, two] of seen) {
    expect(one.state).toBe('reading');
    expect(one.files.done + one.files.waiting!).toBe(6);
    expect(one.connected).toBeNull();
    expect(two).toMatchObject({ state: 'waiting', after: 'First', look: null, files: { done: 0, waiting: null } });
  }
  expect(await report(second.id)).toMatchObject({ state: 'idle', after: null, files: { done: 2, waiting: 0 } });
});

test('a source paused half way keeps what was read, says what is left, and goes on from there', async () => {
  const { id } = await connect('Harbour', notes(5));
  await scan((_, done) => { if (done === 2) app.mind.sources.pause(id, true); });
  const paused = await report(id);
  expect(paused).toMatchObject({ state: 'stopped', files: { done: 3, waiting: 2 }, records: 3, readAt: null });
  // It was not read to its end, so it does not say it was.
  expect(paused.source.scannedAt).toBeNull();
  expect(activity(id)).toMatchObject({ added: 3 });
  app.mind.sources.pause(id, false);
  await scan();
  expect(await report(id)).toMatchObject({ state: 'idle', files: { done: 5, waiting: 0 }, records: 5, readAt: expect.any(Number) });
  expect(activity(id)).toMatchObject({ added: 5 });
});

test('what was read before Lumen quits is on the timeline, once', async () => {
  const { id } = await connect('Harbour', notes(5));
  const quit = new AbortController();
  await expect(scan((_, done) => { if (done === 3) quit.abort(); }, quit.signal)).rejects.toThrow();
  expect(activity(id)).toMatchObject({ added: 3 });
  expect((await report(id)).files).toMatchObject({ done: 3, failed: 0, waiting: 2 });
});

const user = test.skipIf(process.platform === 'win32' || process.getuid?.() === 0);
user('a folder that cannot be opened is named, and its files are not called missing', async () => {
  const { root, id } = await connect('Harbour', { 'plan.md': 'Plan.', 'closed/one.md': 'One.', 'closed/in/two.md': 'Two.' });
  await scan();
  chmodSync(join(root, 'closed'), 0);
  try {
    await scan();
    expect(await report(id)).toMatchObject({ look: { locked: { n: 1, names: ['closed'] } }, files: { done: 3, missing: 0 } });
  } finally { chmodSync(join(root, 'closed'), 0o700); }
  rmSync(join(root, 'closed'), { recursive: true });
  await scan();
  expect(await report(id)).toMatchObject({ look: { locked: { n: 0 } }, files: { done: 1, missing: 2 } });
});

test('try again reads only what was asked for, and never brings back a record the user deleted', async () => {
  const { root, id } = await connect('Harbour', { 'a.docx': 'broken', 'b.docx': 'broken', 'empty.md': '', 'plan.md': 'Plan.' });
  await scan();
  const record = (await found(id, { q: 'plan' })).files[0]!.record!;
  app.store.deleteRecord(record.id);
  utimesSync(join(root, 'plan.md'), 1, 1);
  await scan();
  expect((await report(id)).reasons).toContainEqual({ state: 'skipped', reason: 'mind_deleted', n: 1 });
  const again = (body?: unknown) => call<{ changed: number }>('POST', `/api/mind/sources/${id}/retry`, body);
  expect(await again({ reason: 'mind_deleted' })).toEqual({ changed: 0 });
  expect(await again({ path: 'plan.md' })).toEqual({ changed: 0 });
  expect(await again({ path: 'a.docx' })).toEqual({ changed: 1 });
  expect(await again({ reason: 'data_file_invalid' })).toEqual({ changed: 2 });
  expect(await again()).toEqual({ changed: 3 });
  await expect(again({ reason: "x' OR 1=1" })).rejects.toThrow('invalid_request');
  await expect(again({ folder: 'x' })).rejects.toThrow('invalid_request');
});

test('the list of files holds what each number counts, a page at a time', async () => {
  const { id } = await connect('Harbour', { ...notes(60, 'work/'), 'Trà đá.md': 'Trà.', 'sound.mp3': 'x' });
  await scan();
  const first = await found(id, { folder: 'work' });
  expect(first).toMatchObject({ total: 60, next: 'work/note-049.md' });
  const second = await found(id, { folder: 'work', after: first.next! });
  expect(second).toMatchObject({ total: 60, next: null });
  expect(new Set([...first.files, ...second.files].map((file) => file.path)).size).toBe(60);
  expect(first.files[0]).toMatchObject({ state: 'done', reason: null, record: { title: 'note-000' } });
  expect((await found(id, { q: 'TRÀ ĐÁ'.normalize('NFD') })).files.map((file) => file.path)).toEqual(['Trà đá.md']);
  expect((await found(id, { folder: '.' })).total).toBe(2);
  expect((await found(id, { state: 'skipped', reason: 'data_media_needs_setup' })).files).toMatchObject([{ path: 'sound.mp3', record: null }]);
  expect((await found(id, { q: '%' })).total).toBe(0);
  await expect(found(id, { state: 'all' as never })).rejects.toThrow('invalid_request');
  // A deleted record is not shown with its file any more.
  app.store.deleteRecord(first.files[0]!.record!.id);
  expect((await found(id, { q: 'note-000' })).files[0]!.record).toBeNull();
  expect((await report(id)).records).toBe(60);
});

test('a zip is counted like a folder', async () => {
  const path = join(realpathSync(files.home), 'notes.zip');
  writeFileSync(path, zip({ 'plan.md': 'Plan.', 'work/one.md': 'One.', 'work/.secret.md': 'x', '.git/config': 'x', '__MACOSX/work/x.md': 'x', 'passwords.txt': 'x' }));
  const { added } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [path] });
  expect((await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [path] })).added).toEqual([]);
  await scan();
  expect(await report(added[0]!)).toMatchObject({
    look: { complete: true, folders: 2, files: 3, hidden: 1, own: { n: 2 } }, files: { done: 2, skipped: 1, waiting: 0 }, records: 2,
  });
});

test('a source that is not connected has no page, and an address keeps only what the page knows', async () => {
  await expect(report('nothing')).rejects.toThrow('not_found');
  await expect(found('nothing')).rejects.toThrow('not_found');
  const { id } = await connect('Harbour', notes(1));
  await scan();
  await call('DELETE', `/api/mind/sources/${id}`);
  await expect(report(id)).rejects.toThrow('not_found');
  expect(parseImport({ state: 'failed', reason: 'data_size', folder: 'work', q: 'a', source: 'x' })).toEqual({ state: 'failed', reason: 'data_size', folder: 'work', q: 'a' } as never);
  expect(parseImport({ state: 'other', q: 3 }).state).toBeUndefined();
});

const outcome = (id: string) => call<ImportOutcome>('GET', `/api/mind/sources/${id}/outcome`);
const sum = (values: number[]) => values.reduce((all, value) => all + value, 0);

test('what the files turned into adds up from one step to the next', async () => {
  const [lena, omar] = app.store.createRecords('default-contacts', [{ name: 'Lena Ortiz' }, { name: 'Omar Haddad' }]);
  const { root, id } = await connect('Harbour', {
    'one.md': 'Talk with [[Lena Ortiz]] and [[Omar Haddad]].', 'two.txt': 'Call [[Lena Ortiz]] about [[one]].', 'three.md': 'Nobody.', 'gone.md': 'Old.',
    'sound.mp3': 'x', 'plan.docx': 'damaged', 'costs.csv': 'oak,3', 'no-ending': 'x', 'removed.md': 'Bye.',
  });
  await scan();
  rmSync(join(root, 'removed.md'));
  await scan();
  app.store.deleteRecord((await found(id, { q: 'gone' })).files[0]!.record!.id);
  const [seen, all] = [await outcome(id), await report(id)];
  expect(Object.fromEntries(seen.kinds.map(({ kind, ...counts }) => [kind, counts]))).toEqual({
    text: { done: 4, skipped: 0, failed: 0, waiting: 0 }, media: { done: 0, skipped: 1, failed: 0, waiting: 0 },
    word: { done: 0, skipped: 0, failed: 1, waiting: 0 }, sheet: { done: 1, skipped: 0, failed: 0, waiting: 0 }, other: { done: 0, skipped: 1, failed: 0, waiting: 0 },
  });
  // Every step holds as many files as the one before, and as the rest of the page.
  for (const state of ['done', 'skipped', 'failed'] as const) expect(sum(seen.kinds.map((kind) => kind[state]))).toBe(all.files[state]);
  expect(seen.records).toEqual({ linked: 2, alone: 2, deleted: 1 });
  expect(sum(Object.values(seen.records))).toBe(all.files.done);
  // Three links to contacts and one between two of the files.
  expect(seen.links).toEqual({ total: 4, among: 1, to: [{ collectionId: 'default-contacts', links: 3 }] });
  expect(seen.links.total).toBe(all.connected!.links);
  expect(seen.most.map(({ record, links }) => [record.id, links])).toEqual([[lena!.id, 2], [omar!.id, 1]]);
  // Each kind opens the files it counts.
  for (const { kind, ...counts } of seen.kinds) expect((await found(id, { kind })).total).toBe(sum(Object.values(counts)));
  await expect(found(id, { kind: 'all' as never })).rejects.toThrow('invalid_request');
  // A deleted contact takes its links along.
  app.store.deleteRecord(lena!.id);
  expect(await outcome(id)).toMatchObject({ links: { total: 2, among: 1 }, most: [{ links: 1 }] });
  await expect(outcome('nothing')).rejects.toThrow('not_found');
});

test('only questions about records of these files are counted as open', async () => {
  const { id } = await connect('Harbour', { 'plan.md': 'Harbour plan.' });
  const other = await connect('Other', { 'note.md': 'Other note.' });
  await scan();
  const mine = (await found(id)).files[0]!.record!; const theirs = (await found(other.id)).files[0]!.record!;
  const [a, b] = app.store.createRecords('default-notes', [{ title: 'A' }, { title: 'B' }]);
  const items = [[mine, a!, 'connect'], [b!, mine, 'duplicate'], [a!, b!, 'connect'], [theirs, a!, 'connect']] as const;
  app.mind.review.report = () => ({ items: items.map(([left, right, kind]) => ({ left: { id: left.id }, right: { id: right.id }, kind })) }) as never;
  expect((await outcome(id)).open).toEqual({ connect: 1, duplicate: 1, verify: 0, facts: 0 });
  expect((await outcome(other.id)).open).toEqual({ connect: 1, duplicate: 0, verify: 0, facts: 0 });
});

test('a source names its live records, and those of no other', async () => {
  const records = (id: string) => call<SourceRecords>('GET', `/api/mind/sources/${id}/records`);
  const { id } = await connect('Harbour', { 'plan.md': 'Harbour plan.', 'old.md': 'Old plan.', 'sound.mp3': 'x' });
  const other = await connect('Other', { 'note.md': 'Other note.' });
  await scan();
  const idOf = async (source: string, q: string) => (await found(source, { q })).files[0]!.record!.id;
  const [plan, old, note] = [await idOf(id, 'plan'), await idOf(id, 'old'), await idOf(other.id, 'note')];
  const seen = await records(id);
  expect(seen.name).toBe('Harbour');
  expect([...seen.ids].sort()).toEqual([plan, old].sort());
  expect((await records(other.id)).ids).toEqual([note]);
  app.store.deleteRecord(old);
  expect((await records(id)).ids).toEqual([plan]);
  await expect(records('nothing')).rejects.toThrow('not_found');
  await call('DELETE', `/api/mind/sources/${id}`);
  await expect(records(id)).rejects.toThrow('not_found');
});

test('a kind is told by the end of the name', () => {
  expect(['a.MD', 'b/c.docx', 'x.tar.gz', 'README', 'folder.pdf/file', '.md'].map(kindOf)).toEqual(['text', 'word', 'other', 'other', 'other', 'text']);
  expect(parseImport({ kind: 'pdf' }).kind).toBe('pdf');
  expect(parseImport({ kind: 'rest' }).kind).toBeUndefined();
  expect(new Set(FILE_KINDS).size).toBe(FILE_KINDS.length);
});

test('the picture keeps its parts apart and its widths true', () => {
  const { parts, ways, height } = flowLayout(
    [[{ id: 'text', value: 4_000 }, { id: 'pdf', value: 900 }, { id: 'image', value: 1 }], [{ id: 'done', value: 4_900 }, { id: 'skipped', value: 1 }, { id: 'failed', value: 0 }]],
    [{ from: 'text', to: 'done', value: 4_000 }, { from: 'pdf', to: 'done', value: 900 }, { from: 'image', to: 'skipped', value: 1 }, { from: 'pdf', to: 'failed', value: 0 }],
  );
  expect(parts.map((part) => part.id)).toEqual(['text', 'pdf', 'image', 'done', 'skipped']);
  expect(ways).toHaveLength(3);
  for (const column of [0, 1]) {
    const rows = parts.filter((part) => part.column === column);
    rows.forEach((part, index) => {
      expect(part.rowHeight).toBeGreaterThanOrEqual(44);
      expect(part.row + part.rowHeight).toBeLessThanOrEqual((rows[index + 1]?.row ?? height + 0.01));
    });
  }
  const [text, pdf, image] = ['text', 'pdf', 'image'].map((id) => ways.find((way) => way.from === id)!);
  expect(text!.width / pdf!.width).toBeCloseTo(4_000 / 900);
  expect(image!.width).toBe(1.5);
  // Ways that meet lie beside each other, inside the part they reach.
  const done = parts.find((part) => part.id === 'done')!;
  expect(text!.end).toBeCloseTo(done.bar);
  expect(pdf!.end).toBeCloseTo(text!.end + text!.width);
  expect(pdf!.end + pdf!.width).toBeLessThanOrEqual(done.bar + done.barHeight + 0.01);
  expect(flowLayout([[], []], [])).toEqual({ parts: [], ways: [], height: 0 });
});

const runs = (id: string) => call<ImportRuns>('GET', `/api/mind/sources/${id}/runs`);
const NONE = { added: 0, updated: 0, cut: 0, skipped: 0, failed: 0, missing: 0, error: null };
/** Moves everything written so far into the past. */
const later = () => app.store.db.query('UPDATE mind_events SET ts = ts - 60000').run();

test('each look that found something new is listed with what it counted', async () => {
  const { root, id } = await connect('Harbour', { 'one.md': 'One.', 'two.md': 'Two.', 'sound.mp3': 'x', 'broken.docx': 'x', 'long.md': 'word '.repeat(60_000) });
  await connect('Other', { 'else.md': 'Else.' });
  expect(await runs(id)).toEqual({ runs: [], more: false });
  await scan();
  await scan(); // Nothing new, so this is not listed.
  expect(await runs(id)).toMatchObject({ runs: [{ ...NONE, added: 3, cut: 1, skipped: 1, failed: 1 }], more: false });
  // Right after it, so only the order of the entries tells the two apart.
  writeFileSync(join(root, 'one.md'), 'One, changed.');
  rmSync(join(root, 'two.md'));
  await scan();
  expect((await runs(id)).runs).toMatchObject([{ ...NONE, updated: 1, missing: 1 }, { ...NONE, added: 3, cut: 1, skipped: 1, failed: 1 }]);
  later();
  rmSync(root, { recursive: true });
  await scan();
  const { runs: [latest, ...older] } = await runs(id);
  expect(latest).toMatchObject({ ...NONE, error: expect.any(String) });
  expect(older).toHaveLength(2);
  expect(latest!.at).toBeGreaterThan(older[0]!.at);
  await expect(runs('nothing')).rejects.toThrow('not_found');
});

test('only the latest looks are listed, and the list says that there are more', async () => {
  const { id } = await connect('Harbour', {});
  for (let i = 0; i < 50; i += 1) app.mind.timeline.add({ kind: 'added', sourceId: id, count: i + 1 });
  expect(await runs(id)).toMatchObject({ more: false, runs: { length: 50, 0: { added: 50 }, 49: { added: 1 } } });
  for (const kind of ['missing', 'added', 'updated', 'cut', 'skipped', 'failed', 'error'] as const) app.mind.timeline.add({ kind, sourceId: id });
  expect(await runs(id)).toMatchObject({ more: true, runs: { length: 50, 0: { ...NONE, missing: 1, added: 1, updated: 1, cut: 1, skipped: 1, failed: 1, error: expect.any(String) }, 49: { added: 2 } } });
});

test('Activity does not name a record that was deleted for good, nor its file', async () => {
  const { root, id } = await connect('Harbour', { 'first.md': 'First.', 'sound.mp3': 'x' });
  const erase = async (record: string) => {
    const { token } = await call<{ token: string }>('GET', `/api/records/${record}/erase`);
    await call('POST', `/api/records/${record}/erase`, { token, confirm: true });
  };
  const events = (kind: string) => app.store.db.query('SELECT count, record_id AS record, detail FROM mind_events WHERE source_id = ? AND kind = ? ORDER BY id DESC').all(id, kind);
  // Its record is deleted for good while the next file is read, and then Lumen quits.
  const stop = new AbortController();
  const sources = app.mind.sources as unknown as { read: (...all: unknown[]) => Promise<unknown> };
  const read = sources.read.bind(sources);
  let gone = '';
  sources.read = async (...all) => {
    if ((all[2] as { path: string }).path === 'first.md') { const done = await read(...all) as { recordId: string }; gone = done.recordId; return done; }
    await erase(gone);
    stop.abort();
    return read(...all);
  };
  await scan(() => {}, stop.signal).catch(() => {});
  sources.read = read;
  expect(gone).not.toBe('');
  expect(events('added')).toEqual([{ count: 1, record: null, detail: null }]);
  // The file of a record deleted for good goes too, together with another one.
  writeFileSync(join(root, 'second.md'), 'Second.');
  await scan();
  rmSync(join(root, 'first.md')); rmSync(join(root, 'second.md'));
  await scan();
  expect(events('missing')).toEqual([{ count: 2, record: null, detail: 'second.md' }]);
});
