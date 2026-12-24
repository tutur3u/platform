import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { FILE_LIMITS, taken } from '../src/chat-files/types';
import { KeepFolder, SPARE } from '../src/previews/keep-folder';
import type { FolderCopy } from '../src/previews/keep-types';
import { SourceFiles } from '../src/previews/source-file';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

async function setup() {
  const [{ home, cleanup: remove }, spare] = [temporaryHome(), temporaryHome()];
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  cleanup.push(remove, spare.cleanup, app.close);
  const root = join(realpathSync(spare.home), 'Folder');
  mkdirSync(root);
  for (const name of ['a.txt', 'b.csv', 'c.md']) writeFileSync(join(root, name), `${name},one\nwords of ${name},two\n`);
  await app.mind.sources.connect([root]);
  await app.mind.sources.scan(new AbortController().signal, () => {});
  const { id } = app.db.query('SELECT id FROM mind_sources').get() as { id: string };
  const ask = (method: string, source = id) => dispatch(app.routes, new Request(`http://localhost/api/mind/sources/${source}/keep`, { method })) as Promise<FolderCopy>;
  const originals = () => (app.db.query('SELECT count(*) AS n FROM raw_inputs').get() as { n: number }).n;
  return { app, home, root, id, ask, originals };
}
const until = async (done: () => Promise<boolean>) => { for (let tries = 0; tries < 400; tries += 1) { if (await done()) return; await Bun.sleep(25); } throw new Error('It did not end'); };

test('one action copies every file of a folder, says the space first, and only what is missing', async () => {
  const { root, ask, originals } = await setup();
  rmSync(join(root, 'c.md'));
  const first = await ask('GET');
  expect(first).toMatchObject({ files: 3, fits: true, busy: false });
  expect(first.bytes).toBeGreaterThan(60);
  expect(originals()).toBe(0);
  await ask('POST');
  await until(async () => !(await ask('GET')).running);
  expect(await ask('GET')).toMatchObject({ files: 1, ended: { kept: 2, failed: 1 } });
  expect(originals()).toBe(2);
  await expect(ask('GET', 'other')).rejects.toMatchObject({ code: 'not_found' });
});

test('a full disk is said before anything is copied, and ends a copy that is under way', async () => {
  const { app, home, id, originals } = await setup();
  let free = SPARE + 10;
  const keep = (record: string) => { free = SPARE; return Promise.resolve({ id: record } as never); };
  const folders = new KeepFolder(app.store, new SourceFiles(app.store, home), { keep }, home, async () => free);
  expect(await folders.about(id)).toMatchObject({ files: 3, fits: false, free });
  await expect(folders.start(id)).rejects.toMatchObject({ code: 'keep_full' });
  free = SPARE * 2;
  await folders.start(id);
  await until(async () => !(await folders.about(id)).running);
  expect((await folders.about(id)).ended).toEqual({ kept: 1, failed: 0, why: 'full' });
  expect(originals()).toBe(0);
});

test('a copy can be stopped, and another folder waits for it', async () => {
  const { app, home, id } = await setup();
  let release = () => {};
  const keep = () => new Promise<never>((resolve) => { release = () => resolve({} as never); });
  const folders = new KeepFolder(app.store, new SourceFiles(app.store, home), { keep }, home, async () => SPARE * 2);
  app.db.query("INSERT INTO mind_sources (id, kind, path, name, created_at) VALUES ('second', 'folder', '/nowhere/second', 'Second', 1)").run();
  expect((await folders.start(id)).running).toEqual({ done: 0, of: 3 });
  expect((await folders.about('second')).busy).toBe(true);
  await expect(folders.start('second')).rejects.toMatchObject({ code: 'keep_busy' });
  // Pressing it again joins the one that runs.
  expect((await folders.start(id)).running).toEqual({ done: 0, of: 3 });
  await until(async () => { release(); return (await folders.about(id)).running!.done > 0; });
  folders.stop(id);
  await until(async () => { release(); return !(await folders.about(id)).running; });
  expect((await folders.about(id)).ended).toMatchObject({ failed: 0, why: 'stopped' });
});

test('no way leads to the original of a file whose name may mean passwords, also after the person let Lumen read it', async () => {
  const { app, root, id, ask, originals } = await setup();
  const text = 'invented words';
  writeFileSync(join(root, 'passwords.txt'), text);
  const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});
  await scan();
  app.mind.sources.letIn.allow(id, 'passwords.txt', await app.mind.sources.letIn.markAt(id, 'passwords.txt'));
  await scan();
  const recordOf = (path: string) => (app.db.query('SELECT record_id AS id FROM mind_files WHERE path = ?').get(path) as { id: string }).id;
  const record = recordOf('passwords.txt');
  expect(app.store.getRecord(record).data.text).toBe(text);
  const call = (method: string, path: string, body?: unknown, of = record) => dispatch(app.routes, new Request(`http://localhost/api/records/${of}/file${path}`,
    { method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }));
  const give = (name: string, of = record, words = text) => call('POST', '/original', { name, data: Buffer.from(words).toString('base64') }, of);
  const refused = async () => {
    expect(await call('GET', '')).toEqual({ file: null, closed: true });
    for (const [method, path] of [['GET', '/content'], ['GET', '/table'], ['GET', '/document'], ['POST', '/show'], ['POST', '/keep']] as const) await expect(call(method, path)).rejects.toMatchObject({ code: 'not_found' });
    for (const name of ['passwords.txt', 'notes.txt']) await expect(give(name)).rejects.toMatchObject({ code: 'mind_secret' });
  };
  await refused();
  // Another name in the record does not change what was read.
  app.store.updateRecord(record, { ...app.store.getRecord(record).data, path: 'notes.txt' }, undefined, 'user');
  await refused();
  // Without its folder only the record still knows the name.
  const [alone] = app.store.createRecords('mind-library', [{ title: 'passwords', text, path: 'Shop\\passwords.txt' }], 'import');
  await expect(give('passwords.txt', alone!.id)).rejects.toMatchObject({ code: 'mind_secret' });
  // Nor does a file with such a name become the original of another one.
  const words = 'a.txt,one\nwords of a.txt,two\n';
  await expect(give('passwords.txt', recordOf('a.txt'), words)).rejects.toMatchObject({ code: 'mind_secret' });
  expect(originals()).toBe(0);
  expect(await ask('GET')).toMatchObject({ files: 3 });
  await ask('POST');
  await until(async () => !(await ask('GET')).running);
  expect(await ask('GET')).toMatchObject({ files: 0, ended: { kept: 3, failed: 0 } });
  expect(originals()).toBe(3);
});

test('every kind that Lumen keeps the original of is counted, and no other', () => {
  for (const name of ['a.txt', 'a.csv', 'a.pdf', 'a.docx', 'a.xlsx', 'a.pptx', 'a.PNG']) expect([name, taken(name, 5)]).toEqual([name, true]);
  for (const name of ['a.exe', 'a.docm', 'a.constructor', 'none']) expect([name, taken(name, 5)]).toEqual([name, false]);
  expect([taken('a.txt', 0), taken('a.txt', FILE_LIMITS.bytes + 1)]).toEqual([false, false]);
});
