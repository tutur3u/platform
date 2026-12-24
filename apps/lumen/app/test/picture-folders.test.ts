import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { ChatFiles } from '../src/chat-files/service';
import { LensStore } from '../src/data/lenses';
import { pictureReader, SEE_LIMITS } from '../src/data/picture-words';
import { RawStore } from '../src/data/raw-store';
import { recordWriter } from '../src/generate/record-line';
import { topics as topicsOf } from '../src/mind/terms';
import type { Source } from '../src/mind/types';
import { readCorpus } from '../src/questions/corpus';
import { atOnce } from '../src/questions/steps';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';
import { says } from './pdf-files';
import { png } from './picture-files';
import { note, scan, sheet } from './scan-files';

const mac = test.skipIf(pictureReader() !== 'Apple Vision');
let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });
const scanAll = () => app.mind.sources.scan(new AbortController().signal, () => {});
const rows = () => Object.fromEntries((app.store.db.query('SELECT path, state, reason, record_id AS record FROM mind_files').all() as { path: string; state: string; reason: string | null; record: string | null }[]).map(({ path, ...row }) => [path, row]));
async function connect(content: Record<string, string | Uint8Array>, name = 'Papers') {
  const root = join(realpathSync(files.home), name);
  mkdirSync(root);
  for (const [name, bytes] of Object.entries(content)) writeFileSync(join(root, name), bytes);
  await app.mind.sources.connect([root], true);
  return root;
}

mac('pictures and scans in a folder become records, and those an earlier Lumen passed over are read at the next look', async () => {
  await connect({ 'note.jpg': note, 'scan.pdf': scan([sheet]), 'blank.png': png(400, 300), 'damaged.png': 'x', 'plan.md': 'The plan.', 'talk.mp3': 'x' });
  await scanAll();
  const first = rows();
  expect(first).toMatchObject({
    'note.jpg': { state: 'done' }, 'scan.pdf': { state: 'done' }, 'plan.md': { state: 'done' }, 'blank.png': { state: 'skipped', reason: 'data_no_words' },
    'damaged.png': { state: 'failed', reason: 'data_file_invalid' }, 'talk.mp3': { state: 'skipped', reason: 'data_media_needs_setup' },
  });
  const { text, topics } = app.store.getRecord(first['note.jpg']!.record!).data;
  expect(String(text)).toStartWith('(Text read from the picture on this Mac.');
  expect(String(topics ?? '')).not.toContain('picture');
  // As an earlier version left them.
  app.store.db.query("UPDATE mind_files SET state = 'skipped', record_id = NULL, text_hash = NULL, reason = CASE path WHEN 'note.jpg' THEN 'data_media_needs_setup' ELSE 'data_empty_text' END WHERE path IN ('note.jpg', 'scan.pdf')").run();
  const at = (path: string) => (app.store.db.query('SELECT updated_at AS at FROM mind_files WHERE path = ?').get(path) as { at: number }).at;
  const before = ['blank.png', 'talk.mp3', 'plan.md'].map(at);
  await scanAll();
  expect(rows()).toMatchObject({ 'note.jpg': { state: 'done' }, 'scan.pdf': { state: 'done' } });
  // What was looked at and has no words, or still has no reader, is not opened at every look.
  expect(['blank.png', 'talk.mp3', 'plan.md'].map(at)).toEqual(before);
}, 240_000);

test('a record made from a scan counts as untouched when its import is undone, also without its history', async () => {
  // The words of a scan of two pages, in a file that every system reads.
  await connect({ 'scan.md': '(Page 1: text read from the picture on this Mac.)\nOak shelves\n\n(Page 2: text read from the picture on this Mac.)\nElm benches' });
  await scanAll();
  const { id } = app.mind.sources.list()[0]!;
  const { text, topics } = app.store.getRecord(rows()['scan.md']!.record!).data;
  // Only then does this test tell the two apart.
  expect(topics).not.toBe(topicsOf(String(text)).join(', '));
  app.store.db.query('UPDATE record_versions SET fields = NULL').run();
  expect(app.mind.sources.plan(id)).toMatchObject({ deleted: 1, kept: 0 });
}, 30_000);

mac('new texts of every folder come before any picture, and pictures stop for them after a while', async () => {
  await connect({ 'a.jpg': note, 'b.jpg': Buffer.concat([note, Buffer.from('b')]), 'scan.pdf': scan([sheet]) }, 'Photos');
  await connect({ 'plan.md': 'The harbour opens in spring.' }, 'Texts');
  const order: string[] = [];
  const look = (ms: number) => app.mind.sources.scan(new AbortController().signal, (current) => order.push(current), ms);
  expect(await look(0)).toMatchObject({ read: 2, more: true });
  // The scan was opened to see that it has no text, and waits with the pictures.
  expect(order).toEqual(['Photos/scan.pdf', 'Texts/plan.md', 'Photos/a.jpg']);
  expect(app.mind.sources.list().map(({ name, scannedAt }) => [name, scannedAt !== null])).toEqual([['Texts', true], ['Photos', false]]);
  order.length = 0;
  writeFileSync(join(realpathSync(files.home), 'Texts', 'new.md'), 'Boats leave at six.');
  expect(await look(0)).toMatchObject({ read: 2, more: true });
  expect(order).toEqual(['Photos/scan.pdf', 'Texts/new.md', 'Photos/b.jpg']);
  expect(await look(Infinity)).toMatchObject({ read: 1, more: false });
  expect(Object.values(rows()).every(({ state }) => state === 'done')).toBe(true);
}, 60_000);

mac('macOS is made ready only once a chat box is open or there is something to read', async () => {
  const root = await connect({ 'plan.md': 'The harbour opens in spring.' });
  // A process of its own, where nothing was read yet.
  const script = `const { openApp } = await import('./src/app.ts'); const { dispatch } = await import('./src/server/router.ts'); const { memoryKeychain } = await import('./test/helpers.ts'); const { watchReaders } = await import('./test/scan-files.ts');
    const [home, root] = process.argv.slice(-2); const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' }); const watch = watchReaders(process.pid);
    await app.mind.sources.connect([root]); const { read } = await app.mind.sources.scan(new AbortController().signal, () => {}); await Bun.sleep(500);
    const before = watch.sides(); const ask = () => dispatch(app.routes, new Request('http://localhost/api/chat-files/reader'));
    const first = await ask(); while ((await ask()).preparing) await Bun.sleep(100);
    console.log(JSON.stringify([read, before, typeof first.preparing, await watch.stop()])); app.close();`;
  const own = temporaryHome();
  try {
    const child = Bun.spawn([process.execPath, '-e', script, own.home, root], { cwd: join(import.meta.dir, '..'), stdout: 'pipe', stderr: 'pipe' });
    expect([await new Response(child.stdout).text(), await new Response(child.stderr).text()]).toEqual(['[1,[],"boolean",["1000"]]\n', '']);
  } finally { own.cleanup(); }
}, 200_000);

mac('a picture that was moved keeps its record, also when others are read first', async () => {
  const root = await connect({ 'note.jpg': note, 'other.jpg': Buffer.concat([note, Buffer.from('other')]) });
  await scanAll();
  const { record } = rows()['note.jpg']!;
  renameSync(join(root, 'note.jpg'), join(root, 'village.jpg'));
  writeFileSync(join(root, 'new.jpg'), Buffer.concat([note, Buffer.from('newer')]));
  for (let more = true; more;) ({ more } = await app.mind.sources.scan(new AbortController().signal, () => {}, 0));
  expect(rows()['village.jpg']).toMatchObject({ state: 'done', record });
  expect(rows()['note.jpg']).toBeUndefined();
}, 60_000);

mac('a folder can keep its pictures unread, and reads them once it may', async () => {
  await connect({ 'note.jpg': note, 'mixed.pdf': scan([says('The harbour opens at seven in the morning'), sheet]), 'scan.pdf': scan([sheet]), 'plan.md': 'The plan.' });
  const { id } = app.mind.sources.list()[0]!;
  const may = async (pictures: boolean) => (await dispatch(app.routes, new Request(`http://localhost/api/mind/sources/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pictures }) })) as { sources: Source[] }).sources[0]!.pictures;
  expect(app.mind.sources.list()[0]!.pictures).toBe(true);
  expect(await may(false)).toBe(false);
  await scanAll();
  expect(rows()).toMatchObject({ 'note.jpg': { state: 'skipped', reason: 'data_pictures_off' }, 'scan.pdf': { state: 'skipped', reason: 'data_pictures_off' }, 'plan.md': { state: 'done' } });
  const mixed = () => String(app.store.getRecord(rows()['mixed.pdf']!.record!).data.text);
  expect(mixed()).toBe('(Pages not read completely: 2.)\n\nThe harbour opens at seven in the morning');
  expect(await may(true)).toBe(true);
  await scanAll();
  expect(rows()).toMatchObject({ 'note.jpg': { state: 'done' }, 'scan.pdf': { state: 'done' } });
  expect(mixed()).toContain('(Page 2: text read from the picture');
}, 60_000);

mac('a name that speaks of passwords keeps a picture closed, also one that an earlier Lumen passed over', async () => {
  await connect({ 'passwords.jpg': note, 'mật khẩu wifi.jpg': note, 'note.jpg': note });
  app.store.db.query("INSERT INTO mind_files (source_id, path, size, mtime, state, reason, updated_at) SELECT id, 'passwords.jpg', ?, 1, 'skipped', 'data_media_needs_setup', 1 FROM mind_sources").run(note.length);
  await scanAll();
  expect(rows()).toMatchObject({ 'note.jpg': { state: 'done' } });
  for (const name of ['passwords.jpg', 'mật khẩu wifi.jpg']) expect(Object.entries(rows()).find(([path]) => path.normalize('NFC') === name)![1]).toMatchObject({ state: 'skipped', reason: 'mind_secret', record: null });
}, 60_000);

mac('a picture that was let in is read, and one that is closed again while the first is read stays closed', async () => {
  await connect({ 'passwords a.jpg': note, 'passwords b.jpg': Buffer.concat([note, Buffer.from('b')]), 'plan.md': 'The plan.' });
  await scanAll();
  expect(rows()).toMatchObject({ 'passwords a.jpg': { reason: 'mind_secret' }, 'passwords b.jpg': { reason: 'mind_secret' } });
  const { sources } = app.mind;
  const { id } = sources.list()[0]!;
  for (const path of ['passwords a.jpg', 'passwords b.jpg']) sources.letIn.allow(id, path, await sources.letIn.markAt(id, path));
  const order: string[] = [];
  await sources.scan(new AbortController().signal, (current) => { order.push(current); if (current.endsWith('a.jpg')) sources.letIn.allow(id, 'passwords b.jpg', null); });
  expect(order).toEqual(['Papers/passwords a.jpg']);
  expect(rows()).toMatchObject({ 'passwords a.jpg': { state: 'done' }, 'passwords b.jpg': { state: 'skipped', reason: 'mind_secret', record: null } });
}, 60_000);

mac('a file there was no time for is tried once more, and is not tried for ever', async () => {
  await connect({ 'note.jpg': note });
  await scanAll();
  const forget = () => app.store.db.query("UPDATE mind_files SET state = 'failed', record_id = NULL, text_hash = NULL, reason = 'data_media_late'").run();
  const limit = SEE_LIMITS.ms;
  forget();
  try {
    SEE_LIMITS.ms = 1;
    await scanAll();
    expect(rows()['note.jpg']).toMatchObject({ state: 'failed', reason: 'data_file_heavy' });
  } finally { SEE_LIMITS.ms = limit; }
  forget();
  await scanAll();
  expect(rows()['note.jpg']).toMatchObject({ state: 'done' });
}, 60_000);

mac('the pages left out of a long scan are said in its record, however much of the text it holds', async () => {
  const pages = SEE_LIMITS.pages;
  // Small enough to stay on the page. What lies beyond its edge is no text of it.
  await connect({ 'long.pdf': scan([...Array.from({ length: 20 }, (_, at) => says(`${'abcdefghijklmnopqrst'[at]!.repeat(5)} `.repeat(200), 72, 700, 0.5)), sheet, sheet, sheet]) });
  try {
    SEE_LIMITS.pages = 1;
    await scanAll();
  } finally { SEE_LIMITS.pages = pages; }
  const { text } = app.store.getRecord(rows()['long.pdf']!.record!).data;
  expect(String(text).length).toBeGreaterThan(19_000);
  expect(String(text)).toStartWith('(Pages not read completely: 22-23.)');
}, 60_000);

test('a model is told what a machine read, also with a part of the text that does not say so', async () => {
  await connect({ 'pier.md': '(Page 2: text read from the picture on this Mac.)\nOak shelves', 'quay.md': 'Oak shelves' });
  await scanAll();
  const line = (path: string, part: boolean) => recordWriter(app.store, {}).line({ record: app.store.getRecord(rows()[path]!.record!), title: 'Pier', ...(part && { hit: { path: [], excerpt: 'Oak shelves' } }) }, 1, '', () => true).text('');
  expect(line('pier.md', true)).toMatch(/read from a picture by a program.*Oak shelves/s);
  expect(line('pier.md', false)).toContain('read from a picture by a program');
  expect(line('quay.md', true)).not.toContain('by a program');
}, 30_000);

test('questions from the records are made of the words in a picture, not of what Lumen wrote above them', async () => {
  await connect({ 'pier.md': '(Pages not read completely: 7.)\n\n(Page 2: text read from the picture on this Mac. [?] marks what is uncertain.)\nOak shelves for Mira Holt [?]' });
  await scanAll();
  const [doc] = [...atOnce(readCorpus(app.store)).docs.values()].filter(({ file }) => file);
  // The mark stays, so that the line is still found in the record.
  expect(doc!.lines.filter(Boolean)).toEqual(['Oak shelves for Mira Holt [?]']);
}, 30_000);

test('a chat picture that was cut off gets its words by itself, and what a person wrote stays', async () => {
  const raw = new RawStore(data.home, app.store);
  // The first time each picture takes too long.
  const seen = new Set<string>();
  const media = { process: (_path: string, _mime: string, title: string, _options: unknown, signal?: AbortSignal) => {
    if (seen.has(title)) return Promise.resolve('Oak shelves for the harbour');
    seen.add(title);
    return new Promise<string>((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason)));
  } };
  const chat = new ChatFiles({ store: app.store, raw, lenses: new LensStore(app.store), media, sources: app.mind.sources, logger: app.logger }, 30);
  const text = (id: string) => app.store.getRecord(id).data.text;
  const add = async (name: string, width: number) => (await chat.add(name, Buffer.from(png(width, 30)), 'en')).original;
  try {
    const cut = await add('a.png', 40);
    expect([cut.text, raw.get(cut.id).error]).toEqual([false, 'data_media_late']);
    const own = await add('b.png', 41);
    app.store.updateRecord(own.record, { ...app.store.getRecord(own.record).data, text: 'What I saw' });
    for (let tries = 0; tries < 400 && (raw.get(cut.id).error || raw.get(own.id).error); tries += 1) await Bun.sleep(20);
    expect([text(cut.record), text(own.record)]).toEqual(['Oak shelves for the harbour', 'What I saw']);
    expect([raw.get(cut.id).error, raw.get(own.id).error]).toEqual([null, null]);
    // Nothing is read in the background any more, but one that is added again is read at once.
    chat.close();
    const late = await add('c.png', 42);
    expect(late.text).toBe(false);
    expect(await add('c.png', 42)).toMatchObject({ record: late.record, text: true });
  } finally { chat.close(); }
}, 60_000);
