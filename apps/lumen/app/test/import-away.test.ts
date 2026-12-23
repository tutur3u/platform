import { afterEach, beforeEach, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { crc32 } from 'node:zlib';
import { openApp } from '../src/app';
import { walkFolder } from '../src/mind/files';
import type { ImportReport } from '../src/mind/import-report';
import type { Progress } from '../src/mind/sources';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const report = (id: string) => call<ImportReport>('GET', `/api/mind/sources/${id}/report`);
const scan = (progress: Progress = () => {}) => app.mind.sources.scan(new AbortController().signal, progress);
const records = () => app.store.listCollections().some((item) => item.id === 'mind-library') ? app.store.listRecords('mind-library', { limit: 1_000 }).records : [];
const events = (id: string) => (app.store.db.query('SELECT kind, count, detail FROM mind_events WHERE source_id = ? ORDER BY id').all(id) as { kind: string; count: number; detail: string | null }[]);
const connect = async (path: string) => (await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [path] })).added[0]!;

function folder(name: string, content: Record<string, string>) {
  const root = join(realpathSync(files.home), name);
  mkdirSync(root);
  for (const [path, text] of Object.entries(content)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  return root;
}
const notes = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`note-${i}.md`, `Harbour note number ${i}.`]));

/** Entries are stored as they are. A name may come twice. */
function zip(entries: [string, string][]) {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const [name, text] of entries) {
    const body = Buffer.from(text), title = Buffer.from(name), head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt32LE(crc32(body), 14); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(body.length, 22); head.writeUInt16LE(title.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt32LE(crc32(body), 16); entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(body.length, 24); entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(head, title, body); list.push(entry, title);
    at += head.length + title.length + body.length;
  }
  const directory = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, directory, end]);
}

const user = test.skipIf(process.platform === 'win32' || process.getuid?.() === 0);
user('a folder that can be listed but not entered is named, keeps its files, and the numbers add up', async () => {
  const root = folder('Harbour', { 'plan.md': 'Plan.', 'closed/one.md': 'One.', 'closed/two.md': 'Two.', 'closed/in/three.md': 'Three.' });
  const id = await connect(root);
  await scan();
  for (const mode of [0o444, 0]) {
    chmodSync(join(root, 'closed'), mode);
    try {
      await scan();
      const seen = await report(id);
      expect(seen).toMatchObject({ source: { error: null }, look: { files: 4, locked: { n: 1, names: ['closed'] } }, files: { done: 4, missing: 0 } });
    } finally { chmodSync(join(root, 'closed'), 0o700); }
  }
  await scan();
  expect(await report(id)).toMatchObject({ look: { files: 4, locked: { n: 0 } }, files: { done: 4, missing: 0 } });
  expect(records()).toHaveLength(4);
  expect(events(id).map((event) => event.kind)).toEqual(['source', 'added']);
});

user('a source Lumen may not open says so, and everything in it stays', async () => {
  const root = folder('Harbour', notes(3));
  const path = join(realpathSync(files.home), 'more.zip');
  writeFileSync(path, zip([['a.md', 'First.']]));
  const ids = [await connect(root), await connect(path)];
  await scan();
  for (const mode of [0o444, 0]) {
    chmodSync(root, mode); chmodSync(path, 0);
    try {
      await scan();
      for (const id of ids) expect(await report(id)).toMatchObject({ source: { error: 'mind_no_access' }, files: { missing: 0, failed: 0 } });
    } finally { chmodSync(root, 0o700); chmodSync(path, 0o600); }
    await scan();
    for (const id of ids) expect((await report(id)).source.error).toBeNull();
  }
  expect(records()).toHaveLength(4);
});

user('a file Lumen may not open says so once, and is read when it may', async () => {
  const root = folder('Harbour', { 'plan.md': 'Plan.', 'shut.md': 'Shut.' });
  const id = await connect(root);
  chmodSync(join(root, 'shut.md'), 0);
  try {
    await scan(); await scan();
    expect((await report(id)).reasons).toEqual([{ state: 'failed', reason: 'mind_no_access', n: 1 }]);
    expect(events(id).filter((event) => event.kind === 'failed')).toHaveLength(1);
  } finally { chmodSync(join(root, 'shut.md'), 0o600); }
  await scan();
  expect(await report(id)).toMatchObject({ files: { done: 2, failed: 0 }, reasons: [] });
});

for (const [name, leaves] of [['goes away', false], ['leaves an empty folder behind', true]] as const) test(`a drive that ${name} while its files are read marks nothing missing or damaged`, async () => {
  const root = folder('Drive', notes(8));
  const id = await connect(root);
  await scan((_, done) => { if (done === 3) { renameSync(root, `${root} elsewhere`); if (leaves) mkdirSync(root); } });
  expect(await report(id)).toMatchObject({ source: { error: 'mind_missing' }, files: { done: 3, failed: 0, missing: 0, waiting: 5 } });
  await scan();
  expect(await report(id)).toMatchObject({ source: { error: leaves ? 'mind_emptied' : 'mind_missing' }, files: { done: 3, failed: 0, missing: 0 } });
  if (leaves) rmSync(root, { recursive: true });
  renameSync(`${root} elsewhere`, root);
  await scan();
  expect(await report(id)).toMatchObject({ source: { error: null }, files: { done: 8, failed: 0, missing: 0 } });
  expect(records()).toHaveLength(8);
  expect(events(id).some((event) => event.kind === 'missing' || event.kind === 'failed')).toBe(false);
});

test('a drive that goes away while it is looked through is not a folder without files', async () => {
  const root = folder('Drive', { 'a/one.md': 'One.', 'b/two.md': 'Two.' });
  let turns = 0;
  const signal = { throwIfAborted() { if (++turns === 3) renameSync(root, `${root} elsewhere`); } } as AbortSignal;
  await expect(walkFolder(root, signal)).rejects.toThrow('mind_missing');
});

test('a folder inside that is away for a moment leaves no file unread, edited or new', async () => {
  const root = folder('Harbour', { 'plan.md': 'Plan.', 'sub/a.md': 'A.', 'sub/b.md': 'B.', 'sub/c.md': 'C.' });
  const id = await connect(root);
  await scan();
  for (const name of ['a', 'b', 'c', 'new']) writeFileSync(join(root, `sub/${name}.md`), `${name}, as it is now.`);
  await scan((_, done) => { if (done === 1) renameSync(join(root, 'sub'), join(root, '..', 'sub elsewhere')); });
  expect((await report(id)).reasons).toEqual([{ state: 'failed', reason: 'mind_missing', n: 3 }]);
  renameSync(join(root, '..', 'sub elsewhere'), join(root, 'sub'));
  await scan();
  expect(await report(id)).toMatchObject({ files: { done: 5, failed: 0, missing: 0 }, reasons: [] });
  expect(records().map((record) => record.data.text).sort()).toEqual(['Plan.', 'a, as it is now.', 'b, as it is now.', 'c, as it is now.', 'new, as it is now.']);
});

test('a hidden file alone is what a drive can leave behind, and anything else is not', async () => {
  const root = folder('Drive', notes(3));
  const id = await connect(root);
  await scan();
  renameSync(root, `${root} elsewhere`);
  mkdirSync(root);
  writeFileSync(join(root, '.DS_Store'), 'x');
  await scan();
  expect(await report(id)).toMatchObject({ source: { error: 'mind_emptied' }, files: { done: 3, missing: 0 } });
  writeFileSync(join(root, 'other.md'), 'Other.');
  await scan();
  expect(await report(id)).toMatchObject({ source: { error: null }, files: { done: 1, missing: 3 } });
});

test('a file taken out of a folder is still called missing', async () => {
  const root = folder('Harbour', notes(3));
  const id = await connect(root);
  await scan();
  rmSync(join(root, 'note-1.md'));
  await scan();
  expect(await report(id)).toMatchObject({ source: { error: null }, look: { files: 2 }, files: { done: 2, missing: 1 } });
});

test('a zip that holds one name twice gives one record, of the last one, and is not read again at each look', async () => {
  const path = join(realpathSync(files.home), 'twice.zip');
  writeFileSync(path, zip([['plan.md', 'The first plan.'], ['other.md', 'Other.'], ['plan.md', 'The plan that came last.'], ['/etc/abs.md', 'From the root.']]));
  const id = await connect(path);
  await scan();
  const seen = await report(id);
  expect(seen).toMatchObject({ look: { files: 3, twice: { n: 1, names: ['plan.md'] } }, files: { done: 3 } });
  expect(records().map((record) => record.data.text).sort()).toEqual(['From the root.', 'Other.', 'The plan that came last.']);
  expect(seen.folders.map((item) => item.name).sort()).toEqual(['.', 'etc']);
  const before = events(id);
  await scan();
  expect(events(id)).toEqual(before);
});
