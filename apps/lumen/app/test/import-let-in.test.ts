import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openApp } from '../src/app';
import { disk } from '../src/mind/file-mark';
import type { ImportFiles, ImportReport } from '../src/mind/import-report';
import { Allowed } from '../src/mind/secret-files';
import { dispatch } from '../src/server/router';
import { answersWhenRead } from './answers-when-read';
import { memoryKeychain, temporaryHome } from './helpers';
import { zip } from './office-files';

setDefaultTimeout(60_000);

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let answers: () => void;
const { steady, steadyNow } = disk;
beforeEach(() => { answers = answersWhenRead(); data = temporaryHome(); files = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { answers(); app.close(); data.cleanup(); files.cleanup(); Object.assign(disk, { steady, steadyNow }); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const allow = (id: string, path: string, allowed = true, again?: true) => call('POST', `/api/mind/sources/${id}/allow`, { path, allowed, again });
const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});
const texts = () => app.store.listRecords('mind-library', { limit: 1_000 }).records.map((record) => String(record.data.text)).sort();
const put = (root: string, content: Record<string, string>) => { for (const [path, text] of Object.entries(content)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); } };
/** What the row of a file says, and which buttons it gives. */
const row = async (id: string, path: string) => {
  const file = (await call<ImportFiles>('GET', `/api/mind/sources/${id}/found`)).files.find((item) => item.path === path);
  return file && [file.state, file.secret, file.renamed ?? false, file.record?.title];
};
async function connect(content: Record<string, string>) {
  const root = join(realpathSync(files.home), 'Harbour');
  mkdirSync(root);
  put(root, { 'plan.md': 'Plan.', ...content });
  const { added } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [root] });
  await scan();
  const opened: string[] = [];
  const sources = app.mind.sources as unknown as { read: (...all: unknown[]) => Promise<unknown> };
  const read = sources.read.bind(sources);
  sources.read = (...all) => { const file = all[2] as { path: string; read: () => Promise<Buffer> }; return read(...all.slice(0, 2), { ...file, read: () => { opened.push(file.path); return file.read(); } }, ...all.slice(3)); };
  return { root, id: added[0]!, opened };
}
const key = (path: string) => createHash('sha256').update(path).digest('hex').slice(0, 32);
const setting = (id: string) => `mind.allowed.${id}`;
const saved = (id: string) => JSON.parse(app.store.getSetting(setting(id)) ?? '[]') as string[];
const MARK = /^[0-9a-f]{32}@[0-9a-f]{32}$/;

test('a file that is never read is not taken for one that was', async () => {
  const { id } = await connect({ 'token.txt': 'Let in.' });
  const sources = app.mind.sources as unknown as { read: () => Promise<unknown> };
  let end = () => {};
  sources.read = () => new Promise((_, reject) => { end = () => reject(new Error('ended')); });
  answersWhenRead(50);
  await expect(allow(id, 'token.txt')).rejects.toThrow('The file was not read within 50 ms.');
  end();
  while (app.mind.busy) await Bun.sleep(1);
});

test('trying again gives no yes: what was taken back in another window stays closed', async () => {
  const { root, id, opened } = await connect({ 'passwords.docx': 'No Word file.' });
  await allow(id, 'passwords.docx');
  expect(await row(id, 'passwords.docx')).toEqual(['failed', 'allowed', false, undefined]);
  await allow(id, 'passwords.docx', true, true);
  expect(opened.splice(0)).toEqual(['passwords.docx', 'passwords.docx']);
  await allow(id, 'passwords.docx', false);
  put(root, { 'passwords.docx': 'Changed since.' });
  await expect(allow(id, 'passwords.docx', true, true)).rejects.toMatchObject({ code: 'mind_taken_back' });
  await scan();
  expect(opened).toEqual([]);
  expect(await row(id, 'passwords.docx')).toEqual(['skipped', 'closed', false, undefined]);
  // Nor for one that nobody was asked about.
  put(root, { 'token.txt': 'Closed.' });
  await scan();
  await expect(allow(id, 'token.txt', true, true)).rejects.toMatchObject({ code: 'mind_taken_back' });
  expect(opened).toEqual([]);
});

test('edited in place it stays let in, and any other file in its place is asked about', async () => {
  const { root, id, opened } = await connect({ 'a/token.txt': 'Let in.', 'b/token.txt': 'Closed b.' });
  const place = join(root, 'a/token.txt');
  await allow(id, 'a/token.txt');
  expect(saved(id)).toEqual([expect.stringMatching(MARK)]);
  expect(app.store.getSetting(setting(id))).not.toContain('token');
  put(root, { 'a/token.txt': 'Let in, and edited.' });
  await scan();
  expect(texts()).toEqual(['Let in, and edited.', 'Plan.']);
  opened.length = 0;
  renameSync(join(root, 'b/token.txt'), place);
  await scan();
  expect([opened, saved(id)]).toEqual([[], []]);
  expect(await row(id, 'a/token.txt')).toEqual(['done', 'closed', false, 'token']);
  // Asked again it is read. Saved as many programs do, by a new file in its place, it is asked about once more.
  await allow(id, 'a/token.txt');
  expect(texts()).toEqual(['Closed b.', 'Plan.']);
  put(root, { 'new.tmp': 'Saved anew.' });
  renameSync(join(root, 'new.tmp'), place);
  await scan();
  expect(texts()).toEqual(['Closed b.', 'Plan.']);
  await expect(allow(id, 'a/token.txt', true, true)).rejects.toMatchObject({ code: 'mind_taken_back' });
});

test('while its source is paused, another file in its place is not read by trying again', async () => {
  const { root, id, opened } = await connect({ 'passwords.docx': 'No Word file.', 'token.txt': 'Closed.' });
  await allow(id, 'passwords.docx');
  await call('PATCH', `/api/mind/sources/${id}`, { paused: true });
  opened.length = 0;
  renameSync(join(root, 'token.txt'), join(root, 'passwords.docx'));
  await expect(allow(id, 'passwords.docx', true, true)).rejects.toMatchObject({ code: 'mind_taken_back' });
  expect([opened, saved(id)]).toEqual([[], []]);
  expect(await row(id, 'passwords.docx')).toEqual(['skipped', 'closed', false, undefined]);
});

test('swapped between the look and opening, nothing of the other file is read, not even through a link', async () => {
  const { root, id } = await connect({ 'token.txt': 'Let in.', 'secrets.json': '{"a":"Closed."}' });
  await allow(id, 'token.txt');
  const place = join(root, 'token.txt');
  const sources = app.mind.sources as unknown as { marked: (...all: unknown[]) => Promise<unknown> };
  const marked = sources.marked.bind(sources);
  for (const swap of [
    () => { rmSync(place); copyFileSync(join(root, 'secrets.json'), place); },
    () => { rmSync(place); symlinkSync(join(root, 'secrets.json'), place); },
  ]) for (const how of [scan, () => allow(id, 'token.txt', true, true)]) {
    rmSync(place, { force: true });
    put(root, { 'token.txt': 'Let in.' });
    await scan();
    await allow(id, 'token.txt');
    put(root, { 'token.txt': 'Let in, longer.' });
    let swapped = 0;
    sources.marked = (...all) => { swap(); swapped += 1; return marked(...all); };
    if (how === scan) await how(); else await expect(how()).rejects.toMatchObject({ code: 'mind_taken_back' });
    sources.marked = marked;
    expect([swapped, texts(), saved(id)]).toEqual([1, ['Let in.', 'Plan.'], []]);
    expect((await row(id, 'token.txt'))?.slice(0, 2)).toEqual(['done', 'closed']);
  }
});

test('under another name the yes goes along with the file, and can be taken back there', async () => {
  const { root, id, opened } = await connect({ 'passwords.txt': 'Let in, a text that moves.' });
  await allow(id, 'passwords.txt');
  renameSync(join(root, 'passwords.txt'), join(root, 'credentials.txt'));
  await scan();
  expect(await row(id, 'credentials.txt')).toEqual(['done', 'allowed', false, 'credentials']);
  renameSync(join(root, 'credentials.txt'), join(root, 'harbour notes.txt'));
  put(root, { 'passwords.txt': 'Another one.', 'credentials.txt': 'And another.' });
  opened.length = 0;
  await scan();
  expect([...new Set(opened)]).toEqual(['harbour notes.txt']);
  expect(await row(id, 'harbour notes.txt')).toEqual(['done', 'allowed', true, 'harbour notes']);
  for (const path of ['passwords.txt', 'credentials.txt']) expect((await row(id, path))?.[1]).toBe('closed');
  expect(saved(id)).toHaveLength(1);
  // Taken back there, no change of it is read any more, also after one more new name.
  await allow(id, 'harbour notes.txt', false);
  put(root, { 'harbour notes.txt': 'Not to be read.' });
  await scan();
  expect(await row(id, 'harbour notes.txt')).toEqual(['done', 'closed', true, 'harbour notes']);
  renameSync(join(root, 'harbour notes.txt'), join(root, 'pier.txt'));
  await scan();
  expect(await row(id, 'pier.txt')).toEqual(['skipped', 'closed', true, undefined]);
  expect(texts().join()).not.toMatch(/Not to be read|nother/);
  await allow(id, 'pier.txt');
  expect(texts()).toContain('Not to be read.');
});

test('a yes whose file is gone is over, but not while its folder or drive only cannot be seen', async () => {
  const { root, id, opened } = await connect({ 'a/token.txt': 'Let in.' });
  await allow(id, 'a/token.txt');
  renameSync(root, `${root} away`);
  await scan();
  expect(saved(id)).toHaveLength(1);
  renameSync(`${root} away`, root);
  await scan();
  expect(await row(id, 'a/token.txt')).toEqual(['done', 'allowed', false, 'token']);
  chmodSync(join(root, 'a'), 0o000);
  try { await scan(); } finally { chmodSync(join(root, 'a'), 0o755); }
  expect(saved(id)).toHaveLength(1);
  rmSync(join(root, 'a/token.txt'));
  await scan();
  expect(saved(id)).toEqual([]);
  opened.length = 0;
  put(root, { 'a/token.txt': 'Another one.' });
  await scan();
  expect(opened).toEqual([]);
});

test('where a disk gives no certain number, any change of the file asks again', async () => {
  Object.assign(disk, { steady: async () => false, steadyNow: () => false });
  const { root, id, opened } = await connect({ 'token.txt': 'Let in.' });
  await allow(id, 'token.txt');
  await scan();
  expect(await row(id, 'token.txt')).toEqual(['done', 'allowed', false, 'token']);
  const place = join(root, 'token.txt');
  opened.length = 0;
  // The same length and another time, then the other way round.
  writeFileSync(place, 'Let on.');
  const later = new Date(Date.now() + 5_000);
  utimesSync(place, later, later);
  await scan();
  expect((await row(id, 'token.txt'))?.[1]).toBe('closed');
  await allow(id, 'token.txt');
  writeFileSync(place, 'Let in no more.');
  utimesSync(place, later, later);
  await scan();
  expect((await row(id, 'token.txt'))?.[1]).toBe('closed');
  // Nor does the yes go along to another name.
  await allow(id, 'token.txt');
  renameSync(place, join(root, 'credentials.txt'));
  await scan();
  expect([(await row(id, 'credentials.txt'))?.[1], saved(id)]).toEqual(['closed', []]);
  expect(texts()).not.toContain('Let on, no.');
});

test('in a zip, any change of the zip asks again', async () => {
  const path = join(realpathSync(files.home), 'notes.zip');
  const pack = (text: string) => writeFileSync(path, zip({ 'token.txt': text, 'plan.md': 'Plan.' }));
  pack('Let in.');
  const { added: [id] } = await call<{ added: [string] }>('POST', '/api/mind/sources', { paths: [path] });
  await scan();
  await allow(id, 'token.txt');
  await scan();
  expect(texts()).toEqual(['Let in.', 'Plan.']);
  pack('Another text.');
  await scan();
  expect(texts()).toEqual(['Let in.', 'Plan.']);
  expect((await row(id, 'token.txt'))?.[1]).toBe('closed');
});

test('a yes of an older build is for the file that the first look finds, and is over when there is none', async () => {
  const { root, id, opened } = await connect({ 'token.txt': 'Let in.', 'secrets.json': '{"a":"Taken back."}', 'gone/token.txt': 'Gone.' });
  app.store.setSetting(setting(id), JSON.stringify([key('token.txt'), `-${key('secrets.json')}`, key('gone/token.txt')]));
  rmSync(join(root, 'gone/token.txt'));
  await scan();
  expect(opened).toEqual(['token.txt']);
  expect(saved(id)).toEqual([expect.stringMatching(new RegExp(`^${key('token.txt')}@`)), `-${key('secrets.json')}`]);
  expect((await row(id, 'secrets.json'))?.[1]).toBe('closed');
  put(root, { 'other.tmp': 'Another one.' });
  renameSync(join(root, 'other.tmp'), join(root, 'token.txt'));
  await scan();
  expect(texts()).toEqual(['Let in.', 'Plan.']);
});

test('in a paused source, a yes of an older build is for the file that is found when it is tried again', async () => {
  const { id, opened } = await connect({ 'token.txt': 'Let in.' });
  await call('PATCH', `/api/mind/sources/${id}`, { paused: true });
  app.store.setSetting(setting(id), JSON.stringify([key('token.txt')]));
  await allow(id, 'token.txt', true, true);
  expect([opened, saved(id)]).toEqual([['token.txt'], [expect.stringMatching(MARK)]]);
});

test('an entry that cannot be read is no yes', async () => {
  const { id, opened } = await connect({ 'token.txt': 'Closed.' });
  const [path, mark] = [key('token.txt'), key('x')];
  for (const text of ['', '{', 'null', '7', JSON.stringify({ [path]: 1 }), JSON.stringify([7, null, [path], ` ${path}`, `${path}@`, `${path}@${mark.slice(1)}`, `${path}@${mark}@`, `-${path}@${mark}`, path.slice(1), path.toUpperCase()])]) {
    app.store.db.query("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(`setting.${setting(id)}`, text);
    await scan();
    expect([text, new Allowed(app.store, id).has('token.txt'), opened]).toEqual([text, false, []]);
    await expect(allow(id, 'token.txt', true, true)).rejects.toMatchObject({ code: 'mind_taken_back' });
  }
});

/** How builds before this one read and wrote the setting, up to 77. */
class Before {
  readonly marks: Set<string>;
  constructor(private readonly id: string) { this.marks = new Set(JSON.parse(app.store.getSetting(setting(id)) ?? '[]') as string[]); }
  has(path: string) { return this.marks.has(key(path)); }
  set(path: string, allowed: boolean) {
    const had = this.marks.delete(key(path)) || this.marks.delete(`-${key(path)}`);
    if (allowed || had) this.marks.add(`${allowed ? '' : '-'}${key(path)}`);
    app.store.setSetting(setting(this.id), this.marks.size ? JSON.stringify([...this.marks]) : null);
  }
}

test('back to an older version and forward again: closed there, and nothing is misread', async () => {
  const { root, id, opened } = await connect({ 'token.txt': 'Let in.', 'secrets.json': '{"a":"Taken back."}' });
  await allow(id, 'token.txt');
  await allow(id, 'secrets.json');
  await allow(id, 'secrets.json', false);
  const before = new Before(id);
  expect([before.has('token.txt'), before.has('secrets.json'), before.marks.has(`-${key('secrets.json')}`)]).toEqual([false, false, true]);
  // Forward again without a word: as it was.
  await scan();
  expect((await row(id, 'token.txt'))?.[1]).toBe('allowed');
  expect((await row(id, 'secrets.json'))?.[1]).toBe('closed');
  // Said there and taken back there, or taken back there only.
  before.set('token.txt', true);
  before.set('token.txt', false);
  opened.length = 0;
  put(root, { 'token.txt': 'Not to be read.' });
  await scan();
  expect([(await row(id, 'token.txt'))?.[1], opened]).toEqual(['closed', []]);
  // Said there for a new file: the first look here binds it to that one, not to the one from before.
  put(root, { 'new.tmp': 'Let in there.' });
  renameSync(join(root, 'new.tmp'), join(root, 'token.txt'));
  new Before(id).set('token.txt', true);
  await scan();
  expect(opened).toEqual(['token.txt']);
  expect(texts()).toEqual(['Let in there.', 'Plan.', '{"a":"Taken back."}']);
  expect(saved(id).filter((entry) => entry.startsWith(key('token.txt')))).toEqual([expect.stringMatching(MARK)]);
});

test('of two answers about one file the later one counts, however long the first takes', async () => {
  const { id, opened } = await connect({ 'token.txt': 'Closed.' });
  const report = () => call<ImportReport>('GET', `/api/mind/sources/${id}/report`);
  await Promise.all([allow(id, 'token.txt'), allow(id, 'token.txt', false)]);
  expect([opened, (await row(id, 'token.txt'))?.[1], (await report()).files.skipped]).toEqual([[], 'closed', 1]);
  await Promise.all([allow(id, 'token.txt', false), allow(id, 'token.txt')]);
  expect(opened).toEqual(['token.txt']);
});
