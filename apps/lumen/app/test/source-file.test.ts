import { afterEach, expect, test } from 'bun:test';
import { appendFileSync, chmodSync, linkSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { RAW_MAX_BYTES } from '../src/data/raw-types';
import { answers, inFinder, SourceFiles } from '../src/previews/source-file';
import type { SourceFile } from '../src/previews/source-types';
import type { TablePreview } from '../src/previews/table-types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';
import { zip } from './office-files';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const POSIX = process.platform !== 'win32';

async function setup(files: Record<string, string>, packed = false) {
  const { home, cleanup: remove } = temporaryHome();
  const spare = realpathSync(mkdtempSync(join(tmpdir(), 'lumen-place-')));
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  cleanup.push(() => rmSync(spare, { recursive: true, force: true }), remove, app.close);
  const root = join(spare, packed ? 'pack.zip' : 'folder');
  if (packed) writeFileSync(root, zip(files));
  else for (const [name, text] of Object.entries(files)) { mkdirSync(join(root, name, '..'), { recursive: true }); writeFileSync(join(root, name), text); }
  await app.mind.sources.connect([root]);
  await app.mind.sources.scan(new AbortController().signal, () => {});
  const call = <T>(path: string) => dispatch(app.routes, new Request(`http://localhost${path}`)) as Promise<T>;
  const record = (path: string) => (app.db.query('SELECT record_id AS id FROM mind_files WHERE path = ?').get(path) as { id: string }).id;
  const about = async (id: string) => (await call<{ file: SourceFile | null }>(`/api/records/${id}/file`)).file;
  const content = async (id: string) => (await call<Response>(`/api/records/${id}/file/content`)).text();
  return { app, home, spare, root, call, record, about, content };
}
const CSV = 'city,amount\nHuế,1200\n';
/** Only a Mac has Finder, and only a file in a folder has a place there. */
const FINDER = process.platform === 'darwin' ? { finder: true as const } : {};

test('a file is read where it is, in a folder and in a zip, as a download that no browser runs', async () => {
  for (const packed of [false, true]) {
    const { record, about, content, call } = await setup({ 'Sales/orders.csv': CSV, 'page.html': '<script>alert(1)</script><p>Some words</p>' }, packed);
    const id = record('Sales/orders.csv');
    expect(await about(id)).toEqual({ name: 'orders.csv', source: packed ? 'pack.zip' : 'folder', bytes: Buffer.byteLength(CSV), ...(!packed && FINDER) });
    expect(await content(id)).toBe(CSV);
    expect((await call<TablePreview>(`/api/records/${id}/file/table`)).sheets[0]).toMatchObject({ total: 1, rows: [['Huế', [1200, 0]]] });
    const page = await call<Response>(`/api/records/${record('page.html')}/file/content`);
    expect([page.headers.get('content-type'), page.headers.get('content-disposition')]).toEqual(['application/octet-stream', "attachment; filename*=UTF-8''page.html"]);
    await expect(call(`/api/records/${record('page.html')}/file/table`)).rejects.toMatchObject({ code: 'data_file_format' });
  }
});

test('what the page asks for is a record: a path, an unknown one, a deleted one and one that is no file open nothing', async () => {
  const { app, record, about, content, call } = await setup({ 'orders.csv': CSV });
  for (const asked of ['..%2F..%2Fetc%2Fpasswd', '%2Fetc%2Fpasswd', 'orders.csv', crypto.randomUUID()]) {
    expect(await about(asked)).toBeNull();
    await expect(content(asked)).rejects.toMatchObject({ code: 'not_found' });
  }
  await expect(call('/api/records/../../etc/passwd/file/content')).rejects.toMatchObject({ code: 'not_found' });
  const [note] = app.store.createRecords(app.store.listCollections()[0]!.id, [{ [app.store.listCollections()[0]!.fields[0]!.key]: 'orders.csv' }], 'user');
  expect(await about(note!.id)).toBeNull();
  const id = record('orders.csv');
  app.store.deleteRecord(id);
  expect(await about(id)).toBeNull();
  await expect(content(id)).rejects.toMatchObject({ code: 'not_found' });
});

test('a record names no other file: a path that was changed in the database leads nowhere', async () => {
  const { app, spare, root, record, about, content } = await setup({ 'Sales/orders.csv': CSV });
  writeFileSync(join(spare, 'outside.csv'), 'secret');
  writeFileSync(join(root, '.env'), 'secret'); writeFileSync(join(root, 'id_rsa'), 'secret'); mkdirSync(join(root, '.git')); writeFileSync(join(root, '.git/config.csv'), 'secret');
  const id = record('Sales/orders.csv');
  for (const path of ['../outside.csv', 'Sales/../../outside.csv', join(spare, 'outside.csv'), './Sales/orders.csv', 'Sales//orders.csv', '..\\outside.csv', 'C:/outside.csv', 'Sales/orders.csv\0.txt', '.env', 'id_rsa', '.git/config.csv']) {
    app.db.query('UPDATE mind_files SET path = ? WHERE record_id = ?').run(path, id);
    expect([path, await about(id)]).toEqual([path, null]);
    await expect(content(id)).rejects.toMatchObject({ code: 'not_found' });
  }
});

test.if(POSIX)('a link put in the place of a file, of a folder on the way or of the source is not followed', async () => {
  const { spare, root, record, about, content } = await setup({ 'Sales/orders.csv': CSV });
  const id = record('Sales/orders.csv');
  mkdirSync(join(spare, 'other')); writeFileSync(join(spare, 'other/orders.csv'), 'secret');
  const refused = async () => { expect((await about(id))?.trouble).toBe('mind_missing'); await expect(content(id)).rejects.toMatchObject({ code: 'mind_missing' }); };
  rmSync(join(root, 'Sales/orders.csv')); symlinkSync(join(spare, 'other/orders.csv'), join(root, 'Sales/orders.csv')); await refused();
  rmSync(join(root, 'Sales'), { recursive: true }); symlinkSync(join(spare, 'other'), join(root, 'Sales')); await refused();
  rmSync(root, { recursive: true }); mkdirSync(join(spare, 'third/Sales'), { recursive: true }); writeFileSync(join(spare, 'third/Sales/orders.csv'), 'secret'); symlinkSync(join(spare, 'third'), root); await refused();
});

test.if(POSIX)('a pipe and a folder in the place of a file do not hold Lumen up', async () => {
  const { root, record, content } = await setup({ 'orders.csv': CSV });
  rmSync(join(root, 'orders.csv'));
  expect(Bun.spawnSync(['mkfifo', join(root, 'orders.csv')]).exitCode).toBe(0);
  await expect(content(record('orders.csv'))).rejects.toMatchObject({ code: 'mind_missing' });
  rmSync(join(root, 'orders.csv')); mkdirSync(join(root, 'orders.csv'));
  await expect(content(record('orders.csv'))).rejects.toMatchObject({ code: 'mind_missing' });
}, 10_000);

test('a file that moved, grew too large or may not be opened says so, and is there again when it is back', async () => {
  const { root, record, about, content } = await setup({ 'orders.csv': CSV });
  const [id, path] = [record('orders.csv'), join(root, 'orders.csv')];
  renameSync(path, `${path}.away`);
  expect(await about(id)).toMatchObject({ name: 'orders.csv', source: 'folder', trouble: 'mind_missing' });
  renameSync(`${path}.away`, path);
  expect(await content(id)).toBe(CSV);
  if (POSIX && process.getuid?.() !== 0) { chmodSync(path, 0); expect((await about(id))?.trouble).toBe('mind_no_access'); chmodSync(path, 0o600); }
  truncateSync(path, RAW_MAX_BYTES + 1);
  expect((await about(id))?.trouble).toBe('data_size');
  await expect(content(id)).rejects.toMatchObject({ code: 'data_size' });
  truncateSync(path, 0);
  expect((await about(id))?.trouble).toBe('data_file_invalid');
});

test('a zip that went away, was exchanged or claims less than it holds gives nothing', async () => {
  const { root, record, about } = await setup({ 'orders.csv': CSV }, true);
  const id = record('orders.csv');
  writeFileSync(root, zip({ 'other.csv': CSV })); expect((await about(id))?.trouble).toBe('mind_missing');
  const wrong = zip({ 'orders.csv': CSV }); wrong.writeUInt32LE(3, wrong.indexOf(Buffer.from('PK\x01\x02')) + 24);
  writeFileSync(root, wrong); expect((await about(id))?.trouble).toBe('data_file_invalid');
  writeFileSync(root, 'no zip'); expect((await about(id))?.trouble).toBe('data_file_invalid');
  rmSync(root); expect((await about(id))?.trouble).toBe('mind_missing');
});

test('a source that was disconnected is not read any more, and its record keeps its text', async () => {
  const { app, record, about, content } = await setup({ 'orders.csv': CSV });
  const id = record('orders.csv');
  app.mind.sources.remove(app.mind.sources.list()[0]!.id);
  expect(await about(id)).toBeNull();
  await expect(content(id)).rejects.toMatchObject({ code: 'not_found' });
  expect(app.store.getRecord(id).data.text).toContain('Huế,1200');
});

test('reading changes nothing in the file, also one with a second name', async () => {
  const { root, spare, record, content } = await setup({ 'orders.csv': CSV });
  linkSync(join(root, 'orders.csv'), join(spare, 'second.csv'));
  appendFileSync(join(root, 'orders.csv'), 'Hà Nội,5\n');
  expect(await content(record('orders.csv'))).toBe(`${CSV}Hà Nội,5\n`);
  expect(await Bun.file(join(spare, 'second.csv')).text()).toBe(`${CSV}Hà Nội,5\n`);
});

test('a file that was edited after it was read says so', async () => {
  const { root, record, about } = await setup({ 'orders.csv': CSV });
  const id = record('orders.csv');
  expect((await about(id))?.changed).toBeUndefined();
  appendFileSync(join(root, 'orders.csv'), 'Hà Nội,5\n');
  expect((await about(id))?.changed).toBe(true);
});

test('a drive that does not answer is given up on, and asked again only once it has', async () => {
  const ask = answers(20);
  let [asked, come] = [0, () => {}];
  const hangs = () => { asked += 1; return new Promise<string>((resolve) => { come = () => resolve('late'); }); };
  await expect(ask('/drive', hangs)).rejects.toMatchObject({ code: 'mind_no_answer' });
  await expect(ask('/drive', hangs)).rejects.toMatchObject({ code: 'mind_no_answer' });
  expect(asked).toBe(1);
  expect(await ask('/other', async () => 'here')).toBe('here');
  come();
  await Bun.sleep(0);
  expect(await ask('/drive', async () => 'back')).toBe('back');
  await expect(ask('/drive', async () => { throw new Error('gone'); })).rejects.toThrow('gone');
});

test('a file at its place is shown in Finder and never opened, after the same checks as for reading it', async () => {
  // Without -R it would be opened, and a file can start a program whatever its ending is.
  expect(inFinder('/Shop/notes.txt')).toEqual(['/usr/bin/open', '-R', '/Shop/notes.txt']);
  const { app, home, spare, root, record } = await setup({ 'Sales/orders.csv': CSV, 'page.html': '<p>Some words</p>' });
  const seen: string[] = [];
  const point = async (path: string) => { seen.push(path); };
  const files = new SourceFiles(app.store, home, point);
  const id = record('Sales/orders.csv');
  await files.show(id);
  await files.show(record('page.html'));
  expect(seen).toEqual([join(root, 'Sales/orders.csv'), join(root, 'page.html')]);
  expect((await files.about(id))!.finder).toBe(true);
  for (const asked of ['../../etc/passwd', '/etc/passwd', 'Sales/orders.csv']) await expect(files.show(asked)).rejects.toMatchObject({ code: 'not_found' });
  if (POSIX) {
    writeFileSync(join(spare, 'outside.csv'), 'secret');
    rmSync(join(root, 'Sales/orders.csv')); symlinkSync(join(spare, 'outside.csv'), join(root, 'Sales/orders.csv'));
    await expect(files.show(id)).rejects.toMatchObject({ code: 'mind_missing' });
  }
  for (const path of ['../outside.csv', 'Tool.app/a.csv/../run.sh']) {
    app.db.query('UPDATE mind_files SET path = ? WHERE record_id = ?').run(path, id);
    await expect(files.show(id)).rejects.toMatchObject({ code: 'not_found' });
  }
  const packed = await setup({ 'orders.csv': CSV }, true);
  await expect(new SourceFiles(packed.app.store, packed.home, point).show(packed.record('orders.csv'))).rejects.toMatchObject({ code: 'data_file_format' });
  expect(seen).toHaveLength(2);
});
