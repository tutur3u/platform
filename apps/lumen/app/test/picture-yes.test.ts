import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { pictureReader } from '../src/data/picture-words';
import { RawStore } from '../src/data/raw-store';
import type { Source } from '../src/mind/types';
import { ReadAgain } from '../src/read-again/service';
import { dispatch } from '../src/server/router';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';
import { says } from './pdf-files';
import { note, scan, sheet } from './scan-files';

const mac = test.skipIf(pictureReader() !== 'Apple Vision');
let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let keychain: ReturnType<typeof memoryKeychain>;
/** What was sent to a provider. Each one refuses, for only the way there counts. */
const sent: string[] = [];
const refuse = (async (input: string | URL | Request, init?: RequestInit) => {
  sent.push((await new Request(input, init).text()).normalize('NFC'));
  return Response.json({ error: { message: 'no' } }, { status: 400 });
}) as typeof fetch;
const open = () => { app = openApp(data.home, { keychain, logsPath: ':memory:', fetch: refuse, localFetch: (async () => { throw new Error('offline'); }) as unknown as typeof fetch }); };
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); keychain = memoryKeychain(); sent.length = 0; open(); });
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost/api/${path}`, {
  method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const rows = () => Object.fromEntries((app.store.db.query('SELECT path, state, reason FROM mind_files').all() as { path: string; state: string; reason: string | null }[]).map(({ path, state, reason }) => [path, reason ?? state]));
const source = () => app.mind.sources.list()[0]!;
const withPhoto = () => sent.filter((body) => body.includes('Quỳnh Hương')).length;
const withPlan = () => sent.filter((body) => body.includes('harbour opens in spring')).length;
function folder(name: string, content: Record<string, string | Uint8Array>) {
  const root = join(realpathSync(files.home), name);
  mkdirSync(root);
  for (const [path, bytes] of Object.entries(content)) writeFileSync(join(root, path), bytes);
  return root;
}
/** Lumen goes through everything once, after a start or as it runs: it reads, and then a model may read in the background. */
async function look(start = true) {
  if (start) { app.close(); open(); }
  app.store.setSetting('mind.ai.error', null);
  sent.length = 0;
  await app.mind.run(true);
}
/** A person who said yes to a cloud model in the background, before Lumen could read pictures. */
async function cloud() {
  await call('PUT', 'settings', { values: { 'default.ask.provider': 'openai', 'default.ask.model': 'gpt-test', 'default.generate.provider': 'openai', 'default.generate.model': 'gpt-test' } });
  await call('PUT', 'keys/openai', { value: canaryKey() });
  await call('PUT', 'mind/settings', { ai: true });
  const { ai } = await call<{ ai: { first: { provider: string; model: string; place: string }[] } }>('GET', 'mind/status');
  if (ai.first.length) await call('POST', 'mind/told', { models: ai.first.map(({ provider, model, place }) => ({ provider, model, place })), yes: true });
}
/** A folder as an earlier version left it: connected, looked at, and its picture and scan passed over. */
async function before() {
  await call('POST', 'mind/sources', { paths: [folder('Papers', { 'letter.jpg': note, 'scan.pdf': scan([sheet]), 'plan.md': 'The harbour opens in spring.' })] });
  await look();
  app.store.db.query("UPDATE mind_files SET reason = CASE path WHEN 'letter.jpg' THEN 'data_media_needs_setup' ELSE 'data_empty_text' END WHERE path IN ('letter.jpg', 'scan.pdf')").run();
  expect(app.store.getSetting(`mind.pictures.${source().id}`)).toBeNull();
}
const skipped = () => (app.store.db.query("SELECT coalesce(sum(count), 0) AS n FROM mind_events WHERE kind = 'skipped'").get() as { n: number }).n;

mac('after the update nothing is read or sent of the pictures in an old folder until its switch is on, whatever was agreed to before', async () => {
  await cloud();
  await before();
  const told = skipped();
  await look();
  await look();
  expect(rows()).toEqual({ 'letter.jpg': 'data_pictures_off', 'scan.pdf': 'data_empty_text', 'plan.md': 'done' });
  expect([source().pictures, withPhoto(), skipped()]).toEqual([false, 0, told]);
  // The model does read in the background, so only the switch kept the picture from it.
  expect(withPlan()).toBeGreaterThan(0);

  const { sources } = await call<{ sources: Source[] }>('PATCH', `mind/sources/${source().id}`, { pictures: true });
  expect(sources[0]!.pictures).toBe(true);
  await look(false);
  expect(rows()).toEqual({ 'letter.jpg': 'done', 'scan.pdf': 'done', 'plan.md': 'done' });
  expect(withPhoto()).toBeGreaterThan(0);
}, 120_000);

mac('in a project that stays on this Mac the switch reads the pictures, and nothing of them is sent', async () => {
  await cloud();
  await before();
  await call('PUT', 'ai-scope', { here: true });
  await call('PATCH', `mind/sources/${source().id}`, { pictures: true });
  await look();
  expect(rows()).toEqual({ 'letter.jpg': 'done', 'scan.pdf': 'done', 'plan.md': 'done' });
  expect(sent).toEqual([]);
}, 120_000);

mac('a new folder starts with its pictures only where the person was told, and a second time changes nothing', async () => {
  const [told, dropped] = [folder('Told', { 'letter.jpg': note }), folder('Dropped', { 'other.jpg': Buffer.concat([note, Buffer.from('other')]) })];
  await call('POST', 'mind/sources', { paths: [told], pictures: true });
  await call('POST', 'mind/sources', { paths: [dropped] });
  await call('POST', 'mind/sources', { paths: [dropped], pictures: true });
  expect(app.mind.sources.list().map(({ name, pictures }) => [name, pictures])).toEqual([['Dropped', false], ['Told', true]]);
  await look();
  expect(rows()).toEqual({ 'letter.jpg': 'done', 'other.jpg': 'data_pictures_off' });
  await expect(call('POST', 'mind/sources', { paths: [told], pictures: false })).rejects.toMatchObject({ code: 'invalid_request' });
}, 60_000);

mac('keeping the original of a file, or reading it again, sees no scanned page while the switch of its folder is off', async () => {
  const mixed = scan([says('The harbour opens at seven in the morning'), sheet]);
  await call('POST', 'mind/sources', { paths: [folder('Papers', { 'mixed.pdf': mixed })] });
  await app.mind.sources.scan(new AbortController().signal, () => {});
  const { record } = app.store.db.query('SELECT record_id AS record FROM mind_files').get() as { record: string };
  await call('POST', `records/${record}/file/keep`);
  const kept = () => (app.store.db.query('SELECT text FROM raw_extracts').get() as { text: string }).text;
  expect(kept()).toBe('(Pages not read completely: 2.)\n\nThe harbour opens at seven in the morning');
  // As if an earlier version had kept it.
  app.store.db.query('UPDATE raw_extracts SET recorded_at = 1').run();
  const again = () => new ReadAgain(app.store, new RawStore(data.home, app.store), () => app.mind.settings().running).settled();
  expect((await again()).differ.files).toEqual([]);
  app.store.setSetting('files.reader.scans', null);
  app.mind.sources.seePictures(source().id, true);
  expect((await again()).differ.files.length).toBeGreaterThan(0);
}, 60_000);

/** Runs once, the next time a program looks at a picture. */
async function whileSeen(run: () => void, work: () => Promise<unknown>) {
  const real = Bun.spawn;
  let runs = 0;
  const spy = spyOn(Bun, 'spawn').mockImplementation(((command: string[], options: object) => {
    if (command.includes('/usr/bin/osascript') && !runs++) run();
    return real(command, options);
  }) as typeof Bun.spawn);
  try { await work(); } finally { spy.mockRestore(); }
  return runs;
}
const scanned = () => app.mind.sources.scan(new AbortController().signal, () => {});

mac('switched off while a picture is read, that one is not kept either, and a PDF keeps what is written in it', async () => {
  const mixed = scan([says('The harbour opens at seven in the morning'), sheet]);
  // The program is ready after this one, so the next run is for a file.
  await call('POST', 'mind/sources', { paths: [folder('First', { 'first.jpg': note })], pictures: true });
  await scanned();
  for (const [name, path, bytes] of [['Photos', 'photo.jpg', Buffer.concat([note, Buffer.from('other')])], ['Scans', 'mixed.pdf', mixed]] as const) {
    const { added } = await call<{ added: string[] }>('POST', 'mind/sources', { paths: [folder(name, { [path]: bytes })], pictures: true });
    expect(await whileSeen(() => app.mind.sources.seePictures(added[0]!, false), scanned)).toBe(1);
  }
  expect(rows()).toEqual({ 'first.jpg': 'done', 'photo.jpg': 'data_pictures_off', 'mixed.pdf': 'done' });
  const texts = (app.store.db.query('SELECT r.data FROM records r JOIN mind_files f ON f.record_id = r.id ORDER BY f.path').all() as { data: string }[]).map(({ data }) => JSON.parse(data).text as string);
  expect([texts.length, texts[1]]).toEqual([2, '(Pages not read completely: 2.)\n\nThe harbour opens at seven in the morning']);
}, 120_000);
