import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { type AddedOriginal, typeOfFile } from '../src/chat-files/types';
import { parseNotebook } from '../src/data/code-parse';
import { codeMime, languageOf, NOTEBOOK } from '../src/data/code-types';
import { extractDocument } from '../src/data/text-extract';
import { IGNORE_LIMITS } from '../src/mind/gitignore';
import type { ImportFiles, ImportReport } from '../src/mind/import-report';
import { kindOf } from '../src/mind/import-states';
import { ownCode } from '../src/mind/own-code';
import { CODE_MOST } from '../src/mind/passed-over';
import type { RemovalPlan } from '../src/mind/import-removal';
import { LIBRARY, type Source } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';
import { zip } from './office-files';

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const report = (id: string) => call<ImportReport>('GET', `/api/mind/sources/${id}/report`);
const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});
const texts = () => app.store.listRecords(LIBRARY, { limit: 1_000 }).records.map(({ data }) => String(data.text)).sort();
const rows = (id: string) => Object.fromEntries((app.store.db.query('SELECT path, state, reason FROM mind_files WHERE source_id = ? ORDER BY path').all(id) as { path: string; state: string; reason: string | null }[])
  .map(({ path, state, reason }) => [path, reason ?? state]));

function write(root: string, content: Record<string, string>) {
  for (const [path, text] of Object.entries(content)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}
async function connect(name: string, content: Record<string, string>) {
  const root = join(realpathSync(files.home), name);
  mkdirSync(root);
  write(root, content);
  const { added } = await call<{ sources: Source[]; added: string[] }>('POST', '/api/mind/sources', { paths: [root] });
  return { root, id: added[0]! };
}
/** The person asks for the code of a source. */
const yes = (id: string) => call('POST', `/api/mind/sources/${id}/code`, { read: true });
const many = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`src/part-${i}.ts`, `export const part${i} = ${i};`]));
const read = async (name: string, text: string | Buffer) => (await extractDocument(Buffer.from(text), codeMime(name)!)).text;

test('files with code are known by their ending or their whole name', () => {
  expect(['a.ts', 'B.PY', 'x/Dockerfile', 'x\\Makefile', 'main.rs', 'query.sql'].map((name) => languageOf(codeMime(name)!))).toEqual(['TypeScript', 'Python', 'Dockerfile', 'Make', 'Rust', 'SQL']);
  expect(codeMime('study.ipynb')).toBe(NOTEBOOK);
  for (const name of ['a.txt', 'a.min.js', 'constructor', 'a.constructor', '__proto__', 'toString', 'ts', 'a.', '']) expect(codeMime(name)).toBeUndefined();
  expect(['a.ts', 'Dockerfile', 'study.ipynb', 'a.md', 'noending'].map(kindOf)).toEqual(['code', 'code', 'code', 'text', 'other']);
  expect(typeOfFile('a.py', Buffer.from('print(1)'))).toMatchObject({ kind: 'text' });
  expect(typeOfFile('a.py', Buffer.from('\0\0MZ'))).toBe('files.damaged');
});

test('code stays as it is, below its language, in any character set', async () => {
  expect(await read('tide.py', '# Mực nước\r\ndef tide():\r\n    return 3\r\n')).toBe('Language: Python\n\n# Mực nước\ndef tide():\n    return 3');
  expect(await read('tide.c', Buffer.from([0x2f, 0x2f, 0x20, 0x63, 0x61, 0x66, 0xe9]))).toBe('Language: C\n\n// café');
  expect(await read('tide.sql', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('SELECT 1', 'utf16le')]))).toBe('Language: SQL\n\nSELECT 1');
  await expect(read('tide.go', 'package\0')).rejects.toMatchObject({ code: 'data_file_invalid' });
});

test('a notebook keeps its notes, code, results and errors', async () => {
  const book = { metadata: { title: 'Tides', authors: [{ name: 'Example Writer' }], language_info: { name: 'python' } }, cells: [
    { cell_type: 'markdown', source: ['# Tides\n', 'By month.'] },
    { cell_type: 'code', source: 'print(3)', outputs: [{ text: ['3\n'] }, { data: { 'text/html': '<script>x()</script>', 'image/png': 'AAAA', 'text/plain': '<Chart>' } }, { data: { 'image/png': 'AAAA' } }, { ename: 'ValueError', evalue: '\u001b[31mtoo low\u001b[0m' }] },
    { cell_type: 'code', source: '', outputs: [] }, null, 7,
  ] };
  expect(await read('tides.ipynb', JSON.stringify(book))).toBe([
    'Title: Tides\nAuthor: Example Writer\nLanguage: python', '# Tides\nBy month.', '```python\nprint(3)\n```', 'Output: 3', 'Output: <Chart>', 'Output: a picture, which is not read', 'Error: ValueError: too low',
  ].join('\n\n'));
  for (const broken of ['{', '[]', 'null', '{"cells":4}', `${'['.repeat(200_000)}`]) expect(() => parseNotebook(Buffer.from(broken))).toThrow('data_file_invalid');
});

test('code and notebooks in a chat are shown as the text that was read', async () => {
  const add = (name: string, text: string) => call<AddedOriginal>('POST', '/api/chat-files', { name, data: Buffer.from(text).toString('base64') });
  const book = await add('tides.ipynb', JSON.stringify({ cells: [{ cell_type: 'markdown', source: '# Tides' }] }));
  expect(book.original).toMatchObject({ kind: 'text', text: true });
  // How long its own notation is says nothing about its text.
  expect(book.original.chars).toBeUndefined();
  expect((await add('tide.py', 'print(3)')).original).toMatchObject({ kind: 'text', text: true });
}, 30_000);

/** The code that stays, of files in a source with these lists. */
const own = (paths: string[], lists: Record<string, string>, projects: string[] = []) => ownCode(paths, { projects: new Set(projects), lists: new Map(Object.entries(lists)) });

test('.gitignore is followed as its writers mean it', async () => {
  const lists = { '': '# made\n*.log.ts\n!keep.log.ts\n/dist.ts\nmade/\ndocs/*.tmp.ts\n**/cache/**\nda[t-v]a?.ts\n\\#odd.ts\nend.ts \n', sub: 'only.ts\n/here.ts\n!x.log.ts' };
  const out = ['a.log.ts', 'x/y.log.ts', 'docs/a.tmp.ts', 'x/cache/a.ts', 'datax.ts', 'x/dauaz.ts', '#odd.ts', 'end.ts', 'dist.ts', 'x/made/deep/a.ts', 'sub/only.ts', 'sub/x/only.ts', 'sub/here.ts'];
  const stay = ['keep.log.ts', 'x/dist.ts', 'made.ts', 'docs/x/a.tmp.ts', 'only.ts', 'sub/x/here.ts', 'sub/x.log.ts', 'a.logs.ts', '# made.ts'];
  const found = await own([...out, ...stay], lists);
  expect(found.paths).toEqual(stay);
  // Folders are named, and single files only counted.
  expect(found.ignored).toEqual({ files: out.length, folders: ['x/made'] });
  expect(found.unfollowed).toEqual([]);
  expect((await own(['x/made/a.ts'], lists)).paths).toEqual([]);
});

test('lists that would take long are not followed, Lumen goes on answering, and each is named', async () => {
  const names = Array.from({ length: 200 }, (_, i) => `${'a'.repeat(200 + i % 3)}${i}.ts`);
  const slow = (rules: number, length: number) => `${Array.from({ length: rules }, (_, i) => `*${'a'.repeat(length + i % 5)}?b`).join('\n')}\n*0.ts`;
  /** The longest that a timer had to wait meanwhile. */
  const longest = async (work: () => Promise<unknown>) => {
    let most = 0, last = performance.now();
    const timer = setInterval(() => { const now = performance.now(); most = Math.max(most, now - last); last = now; }, 1);
    const start = performance.now();
    await work();
    most = Math.max(most, performance.now() - last);
    clearInterval(timer);
    return { most, all: performance.now() - start };
  };
  // 990 rules in 102 KB are more than anybody writes, so nobody waits for them. The others fit the limits for one file.
  for (const text of [slow(990, 100), slow(480, 120)]) {
    let found: Awaited<ReturnType<typeof own>> | undefined;
    const { most, all } = await longest(async () => { found = await own(names, { '': text }); });
    expect(found).toMatchObject({ paths: names, ignored: { files: 0 }, unfollowed: ['.gitignore'] });
    expect(most).toBeLessThan(500);
    expect(all).toBeLessThan(5_000);
  }
  // Lists in folders in folders count together.
  const deep = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [Array(i).fill('d').join('/'), slow(480, 100)]));
  const { most, all } = await longest(async () => { expect((await own(names.map((name) => `${Array(11).fill('d').join('/')}/${name}`), deep)).unfollowed).toHaveLength(12); });
  expect(most).toBeLessThan(500);
  expect(all).toBeLessThan(5_000);
  for (const text of ['x\n'.repeat(IGNORE_LIMITS.rules + 1), `${'x'.repeat(IGNORE_LIMITS.pattern + 1)}\na.ts`]) expect((await own(['a.ts'], { '': text })).unfollowed).toEqual(['.gitignore']);
  // A large project with an everyday list is followed to its end.
  const many = Array.from({ length: 20_000 }, (_, i) => `src/part${i % 300}/file-${i}.ts`);
  const everyday = `${Array.from({ length: 100 }, (_, i) => `*.tmp${i}\n/made${i}/`).join('\n')}\npart7/`;
  const large = await own(many, { '': everyday });
  expect([large.unfollowed, large.ignored.folders]).toEqual([[], ['src/part7']]);
}, 60_000);

test('in a project a .gitignore and the folders of programs only decide about code, never about documents', async () => {
  const { root, id } = await connect('Harbour app', {
    'package.json': '{"name":"harbour"}', 'plan.md': 'Plan one.', 'src/tide.ts': 'export const tide = 3;', 'src/bin/run.ts': 'run();',
    'bin/tool.ts': 'x', 'bin/manual.md': 'A manual.', 'coverage/a.md': 'x', 'coverage/b.ts': 'x', 'pods/a.ts': 'x', 'pods/read.txt': 'Others wrote it.', 'node_modules/a/b.ts': 'x',
    '.env': 'KEY=x', 'prod.env.ts': 'x', 'server.crt': 'x', 'secrets.py': 'x', 'store.jks': 'x',
  });
  await yes(id);
  await scan();
  // Names that may mean a key are listed, and those files stay closed.
  const closed = { 'prod.env.ts': 'mind_secret', 'secrets.py': 'mind_secret', 'server.crt': 'mind_secret', 'store.jks': 'mind_secret' };
  const documents = { 'package.json': 'done', 'plan.md': 'done', 'bin/manual.md': 'done', 'coverage/a.md': 'done', 'pods/read.txt': 'done' };
  expect(rows(id)).toEqual({ ...documents, 'src/bin/run.ts': 'done', 'src/tide.ts': 'done', ...closed });
  expect((await report(id)).look).toMatchObject({ files: 11, hidden: 1, own: { n: 1, names: ['node_modules'] }, made: { n: 3, names: ['bin', 'coverage', 'pods'], folders: 3 }, ignored: { n: 0 } });

  // Whatever is left out later, documents are read and kept up to date, and so is code that has a record.
  write(root, { '.gitignore': 'src/\nprivate/\n*.md\n*.key.ts\n', 'plan.md': 'Plan two.', 'private/new.md': 'New.', 'private/a.ts': 'x', 'zebra.key.ts': 'x', 'src/tide.ts': 'export const tide = 4;', 'src/new.ts': 'x' });
  await scan();
  expect(rows(id)).toEqual({ ...documents, 'private/new.md': 'done', 'src/bin/run.ts': 'done', 'src/tide.ts': 'done', ...closed });
  expect(texts()).toEqual(expect.arrayContaining(['Plan two.', 'New.', expect.stringContaining('tide = 4')]));
  const { look } = await report(id);
  expect(look!.ignored).toEqual({ n: 3, names: ['private', 'src'], folders: 2 });
  expect(JSON.stringify(look)).not.toContain('zebra');
  expect((await report(id)).files.missing).toBe(0);

  // One that is too long is not followed, and the page names it.
  write(root, { 'part/.gitignore': 'a.ts\n'.repeat(IGNORE_LIMITS.rules + 1), 'part/a.ts': 'export {};' });
  await scan();
  expect(rows(id)['part/a.ts']).toBe('done');
  expect((await report(id)).look!.unfollowed).toEqual({ n: 1, names: ['part/.gitignore'] });
});

test('names such as bin are read where there is no project', async () => {
  const { id } = await connect('Harbour papers', { 'bin/list.md': 'What was thrown away.', 'out/letter.md': 'A letter.' });
  await scan();
  expect(rows(id)).toEqual({ 'bin/list.md': 'done', 'out/letter.md': 'done' });
});

test('only documents are read until the person asks for the code, and code that was read before is kept up to date', async () => {
  const { root, id } = await connect('Harbour app', { ...many(2), 'README.md': 'Harbour app.' });
  await yes(id);
  await scan();
  expect(await report(id)).toMatchObject({ files: { done: 3, skipped: 0 }, code: { waiting: 0, asks: false, records: 2, reads: true } });

  // As an earlier build left it, which read a little code by itself: that stays and is kept up, new code waits.
  app.store.setSetting(`mind.code.${id}`, 'new');
  write(root, { 'src/more.ts': 'export {};', 'src/part-0.ts': 'export const part0 = "changed";', 'plan.md': 'A plan.' });
  await scan();
  expect(rows(id)).toMatchObject({ 'src/more.ts': 'mind_code', 'src/part-0.ts': 'done', 'plan.md': 'done' });
  const seen = await report(id);
  expect(seen.reasons).toEqual([expect.objectContaining({ reason: 'mind_code', state: 'skipped' })]);
  expect(seen.code).toMatchObject({ waiting: 1, asks: true });

  await call('POST', `/api/mind/sources/${id}/code`, { read: true });
  await scan();
  expect(rows(id)['src/more.ts']).toBe('done');
  expect((await call<ImportFiles>('GET', `/api/mind/sources/${id}/found`)).files.length).toBeGreaterThan(0);
  await expect(call('POST', '/api/mind/sources/none/code', { read: true })).rejects.toBeDefined();
  for (const body of [{}, { read: true, seen: 'x' }, { read: false, seen: 'x' }]) await expect(call('POST', `/api/mind/sources/${id}/code`, body)).rejects.toThrow('invalid_request');
}, 60_000);

test('in a folder connected before Lumen read code none is read by itself, however little there is, and the person is asked once', async () => {
  const { root, id } = await connect('Old folder', { 'plan.md': 'A plan.', 'a.ts': 'export {};', 'b.py': 'b = 1' });
  // As an older Lumen left it: no word about code, and its files listed as a kind it does not read.
  app.store.setSetting(`mind.code.${id}`, null);
  const add = app.store.db.query("INSERT INTO mind_files (source_id, path, size, mtime, state, reason, updated_at) VALUES (?, ?, 1, 1, 'skipped', 'data_file_format', 1)");
  for (const path of ['a.ts', 'b.py', 'gone.ts']) add.run(id, path);
  await scan();
  expect(rows(id)).toEqual({ 'a.ts': 'mind_code', 'b.py': 'mind_code', 'plan.md': 'done' });
  expect((await report(id)).code).toEqual({ waiting: 2, asks: true, records: 0, reads: true });
  // Nor is a new one, or one that changes.
  write(root, { 'c.ts': 'export {};', 'a.ts': 'export const a = 1;' });
  await scan();
  expect(rows(id)).toMatchObject({ 'a.ts': 'mind_code', 'c.ts': 'mind_code' });

  await call('POST', `/api/mind/sources/${id}/code`, { read: false });
  await scan();
  expect((await report(id)).code).toEqual({ waiting: 3, asks: false, records: 0, reads: false });
  // The answer is not final.
  await call('POST', `/api/mind/sources/${id}/code`, { read: true });
  await scan();
  expect(rows(id)).toEqual({ 'a.ts': 'done', 'b.py': 'done', 'c.ts': 'done', 'plan.md': 'done' });
});

test('reading the code is taken back with its records, except those the person made their own, and can be asked for again', async () => {
  const { root, id } = await connect('Harbour app', { ...many(30), 'plan.md': 'A plan.' });
  await call('POST', `/api/mind/sources/${id}/code`, { read: true });
  await scan();
  const mine = app.store.listRecords(LIBRARY, { limit: 100 }).records.find(({ data }) => data.title === 'part-3')!;
  app.store.updateRecord(mine.id, { ...mine.data, text: 'My own words.' });
  const plan = await call<RemovalPlan>('GET', `/api/mind/sources/${id}/removal?of=code`);
  expect(plan).toMatchObject({ deleted: 29, kept: 1 });
  // What the person did not see counted is not deleted.
  const all = await call<RemovalPlan>('GET', `/api/mind/sources/${id}/removal`);
  expect(all.deleted).toBe(30);
  await expect(call('POST', `/api/mind/sources/${id}/code`, { read: false, seen: all.token })).rejects.toThrow('import_changed');
  await call('POST', `/api/mind/sources/${id}/code`, { read: false, seen: plan.token });
  expect(texts()).toEqual(['A plan.', 'My own words.']);
  write(root, { 'src/part-0.ts': 'changed();', 'src/part-3.ts': 'changed();', 'plan.md': 'A new plan.' });
  await scan();
  expect(texts()).toEqual(['A new plan.', 'My own words.']);
  expect((await report(id)).code).toEqual({ waiting: 30, asks: false, records: 1, reads: false });

  await call('POST', `/api/mind/sources/${id}/code`, { read: true });
  await scan();
  expect(texts()).toHaveLength(31);
  expect(texts()).toContain('My own words.');
  await call('DELETE', `/api/mind/sources/${id}`);
  expect(app.store.getSetting(`mind.code.${id}`)).toBeNull();
}, 60_000);

test('code that was moved keeps its record, and code that a project leaves out since is not called gone', async () => {
  const { root, id } = await connect('tides', { 'src/tide.py': 'def tide():\n    return 3', 'src/quay.py': 'def quay():\n    return 5' });
  await yes(id);
  await scan();
  const records = () => Object.fromEntries(app.store.listRecords(LIBRARY, { limit: 10 }).records.map((record) => [String(record.data.path), record.id]));
  const before = records();
  mkdirSync(join(root, 'lib'));
  renameSync(join(root, 'src/tide.py'), join(root, 'lib/water.py'));
  write(root, { '.gitignore': 'src/quay.py\n' });
  await scan();
  expect(records()).toEqual({ 'lib/water.py': before['src/tide.py']!, 'src/quay.py': before['src/quay.py']! });
  expect(rows(id)).toEqual({ 'lib/water.py': 'done', 'src/quay.py': 'done' });
}, 30_000);

test('a zip with a large project follows the same rules', async () => {
  const add = async (name: string, content: Record<string, string>) => {
    const path = join(realpathSync(files.home), name);
    writeFileSync(path, zip(content));
    const { added } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [path] });
    await scan();
    return added[0]!;
  };
  const found = Object.values(rows(await add('app.zip', { ...many(CODE_MOST + 1), 'README.md': 'Zipped app.' })));
  expect([found.filter((state) => state === 'done').length, found.filter((state) => state === 'mind_code').length]).toEqual([1, CODE_MOST + 1]);
  const id = await add('small.zip', { 'app/package.json': '{"a":1}', 'app/.gitignore': 'private/\n*.md', 'app/a.ts': 'x', 'app/plan.md': 'Plan.', 'app/private/b.ts': 'x', 'app/private/c.md': 'C.', 'app/bin/d.ts': 'x' });
  expect(rows(id)).toMatchObject({ 'app/a.ts': 'mind_code', 'app/plan.md': 'done' });
  await yes(id);
  await scan();
  expect(rows(id)).toEqual({ 'app/a.ts': 'done', 'app/package.json': 'done', 'app/plan.md': 'done', 'app/private/c.md': 'done' });
  expect((await report(id)).look).toMatchObject({ files: 4, made: { n: 1, names: ['app/bin'] }, ignored: { n: 1, names: ['app/private'] } });
}, 60_000);
