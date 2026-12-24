import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { openApp } from '../src/app';
import { FileGoes } from '../src/chat-files/goes';
import { ChatFiles } from '../src/chat-files/service';
import { Eraser } from '../src/data/erase';
import { LensStore } from '../src/data/lenses';
import { LATE, pictureReader, REST, UNREADY } from '../src/data/picture-run';
import { RawStore } from '../src/data/raw-store';
import { LumenError } from '../src/errors';
import { en, type MessageKey } from '../src/ui/i18n/en';
import { goesWords } from '../src/ui/lib/files-go';
import { memoryKeychain, temporaryHome } from './helpers';
import { png } from './picture-files';
import { scan, sheet } from './scan-files';

const WORDS = 'Oak shelves for the harbour';
const NEEDS_SETUP = 'data_media_needs_setup';
const rest = REST.ms;
const picture = (width: number) => Buffer.from(png(width, 30));
let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let raw: RawStore;
/** What the reader does with a picture: gives its words, needs too long, did not start, or waits to be let go. */
let does: 'reads' | 'late' | 'unready' | 'waits' = 'reads';
/** What stands in the pictures. */
let words = WORDS;
let asked: string[] = [];
let letGo = new Map<string, () => void>();
let open: ChatFiles[] = [];
beforeEach(() => {
  data = temporaryHome();
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  raw = new RawStore(data.home, app.store);
  does = 'reads'; words = WORDS; asked = []; letGo = new Map(); open = [];
});
afterEach(() => { for (const chat of open) chat.close(); REST.ms = rest; app.close(); data.cleanup(); });
const media = { process: (_path: string, _mime: string, title: string, _options: unknown, signal?: AbortSignal) => {
  asked.push(title);
  if (does === 'reads') return Promise.resolve(words);
  if (does === 'late') return Promise.reject(new LumenError(LATE));
  if (does === 'unready') return Promise.reject(new LumenError(UNREADY));
  return new Promise<string>((done, stop) => { letGo.set(title, () => done(WORDS)); signal!.addEventListener('abort', () => stop(signal!.reason)); });
} };
const start = () => { const chat = new ChatFiles({ store: app.store, raw, lenses: new LensStore(app.store), media, sources: app.mind.sources, logger: app.logger }); open.push(chat); return chat; };
const text = (record: string) => app.store.getRecord(record).data.text || null;
const until = async (true_: () => unknown) => { for (let tries = 0; tries < 400 && !true_(); tries += 1) await Bun.sleep(10); expect(Boolean(true_())).toBe(true); };
/** Saved without its words, by a Lumen that is closed again. */
async function saved(name: string, bytes: Buffer, error: string | null) {
  const now = does;
  does = 'unready';
  const chat = start();
  const { original } = await chat.add(name, bytes, 'en');
  chat.close();
  does = now;
  asked = [];
  raw.extracted(original.id, null, error);
  return original;
}

test('whenever the chat box says that only the name goes, adding the picture brings no words', async () => {
  const goes = new FileGoes({ store: app.store, raw, generation: { describe: () => ({ label: 'Cloud', local: false }), isReady: async () => false } as never, embeddings: { readers: () => [] }, mind: { readers: () => [] },
    pictures: { to: async () => undefined, listed: () => undefined }, reads: () => Boolean(pictureReader()) });
  const say = async (file: string) => {
    const said = await goes.of({ provider: 'anthropic', model: 'any' }, [file]);
    return [said.files[0]!.part, goesWords(said, (key: MessageKey, values = {}) => Object.entries(values).reduce((all, [name, value]) => all.replaceAll(`{${name}}`, String(value)), en[key]), 'en')] as const;
  };
  let width = 40;
  // Cut off, not started, from a Lumen that could not read pictures, looked at without finding words, and broken.
  for (const error of [LATE, UNREADY, NEEDS_SETUP, 'data_no_words', 'data_media_extract_failed']) {
    const bytes = picture(width += 1);
    const { record } = await saved(`${error}.png`, bytes, error);
    const [part, sentence] = await say(`picture:${createHash('sha256').update(bytes).digest('hex')}`);
    const chat = start();
    await chat.add(`${error}.png`, bytes, 'en');
    chat.close();
    const words = text(record);
    expect([error, part, sentence.includes('Only the names go')]).toEqual([error, words ? 'text' : 'name', !words]);
    if (error === LATE || error === UNREADY) expect(words).toBe(WORDS);
    if (error === NEEDS_SETUP) expect(words).toBe(pictureReader() ? WORDS : null);
  }
  // One that is chosen from Library and still waits can have its words by the time the question is sent.
  for (const error of [LATE, UNREADY]) expect((await say(`record:${(await saved(`${error}2.png`, picture(width += 1), error)).record}`))[0]).toBe('text');
}, 60_000);

test('what needs too long is tried once more, and then no more', async () => {
  const { id } = await saved('slow.png', picture(50), LATE);
  does = 'late';
  const chat = start();
  await chat.catchUp();
  expect([asked, raw.get(id).error]).toEqual([['slow.png'], 'data_media_extract_failed']);
  await chat.catchUp();
  expect(asked).toEqual(['slow.png']);
}, 60_000);

test('closing Lumen stops reading again, and the next start goes on', async () => {
  const { id, record } = await saved('a.png', picture(51), LATE);
  does = 'waits';
  const chat = start();
  const run = chat.catchUp();
  await until(() => letGo.has('a.png'));
  chat.close();
  // It ends without anybody letting the picture go.
  expect(await Promise.race([run.then(() => 'ended'), Bun.sleep(5_000).then(() => 'goes on')])).toBe('ended');
  expect([raw.get(id).error, text(record)]).toEqual([LATE, null]);
  does = 'reads';
  await start().catchUp();
  expect([raw.get(id).error, text(record)]).toEqual([null, WORDS]);
}, 60_000);

test('an original that is erased for good while it is read gets no words back', async () => {
  const { id, record } = await saved('gone.png', picture(52), LATE);
  const other = await saved('stays.png', picture(53), LATE);
  does = 'waits';
  const run = start().catchUp();
  await until(() => letGo.has('gone.png'));
  app.store.deleteRecord(record);
  const eraser = new Eraser(data.home, app.store, raw);
  eraser.erase(record, { token: eraser.plan(record).token, chats: [], backup: false });
  letGo.get('gone.png')!();
  await until(() => letGo.has('stays.png'));
  letGo.get('stays.png')!();
  await run;
  const count = (table: string, column: string, value: string) => (app.store.db.query(`SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`).get(value) as { n: number }).n;
  expect([count('raw_extracts', 'raw_id', id), count('records', 'id', record)]).toEqual([0, 0]);
  expect(text(other.record)).toBe(WORDS);
  // The same while a person waits for it: they hear that it is gone, and not of a fault.
  const last = await saved('last.png', picture(57), LATE);
  const added = start().add('last.png', picture(57), 'en');
  await until(() => letGo.has('last.png'));
  app.store.deleteRecord(last.record);
  eraser.erase(last.record, { token: eraser.plan(last.record).token, chats: [], backup: false });
  letGo.get('last.png')!();
  await expect(added).rejects.toMatchObject({ code: 'not_found' });
  expect(count('raw_extracts', 'raw_id', last.id)).toBe(0);
}, 60_000);

test('an original that is missing does not keep the others waiting', async () => {
  const lost = await saved('lost.pdf', Buffer.from(scan([sheet])), LATE);
  await Bun.sleep(5);
  const { id, record } = await saved('b.png', picture(54), LATE);
  rmSync(raw.path(raw.get(lost.id).hash));
  await start().catchUp();
  expect([raw.get(lost.id).error, raw.get(id).error, text(record)]).toEqual(['data_media_extract_failed', null, WORDS]);
}, 60_000);

test('where the reader did not start, the pictures wait for it, and get their words by themselves', async () => {
  REST.ms = 300;
  does = 'unready';
  const chat = start();
  const [a, b] = [(await chat.add('a.png', picture(55), 'en')).original, (await chat.add('b.png', picture(56), 'en')).original];
  expect([raw.get(a.id).error, raw.get(b.id).error]).toEqual([UNREADY, UNREADY]);
  asked = [];
  await chat.catchUp();
  // One tells that it still does not start. The other is not asked too.
  expect(asked).toHaveLength(1);
  does = 'reads';
  await until(() => text(a.record) && text(b.record));
  expect([raw.get(a.id).error, raw.get(b.id).error]).toEqual([null, null]);
}, 60_000);

test('a picture whose words hold a key is read again too, with the key left out', async () => {
  const key = `sk-ant-api03-${'Ab3dEf6hIj9kLm2nOp5q'.repeat(2)}`;
  words = `Harbour office\napi key: ${key}\nopens at seven`;
  const [late, old] = [await saved('late.png', picture(60), LATE), await saved('old.png', picture(61), LATE)];
  const hidden = 'Harbour office\napi key: [redacted]\nopens at seven';
  // By a person who adds it to a question, and by itself.
  const chat = start();
  expect((await chat.add('late.png', picture(60), 'en')).original.text).toBe(true);
  await chat.catchUp();
  expect([text(late.record), text(old.record)]).toEqual([hidden, hidden]);
  expect([raw.get(late.id).error, raw.get(old.id).error]).toEqual([null, null]);
  expect(JSON.stringify([raw.detail(late.id), raw.detail(old.id), app.logger.list()])).not.toContain(key);
}, 60_000);

test('a file that cannot be saved is given up and stands in the log, and the others are read', async () => {
  const a = await saved('a.png', picture(62), LATE);
  await Bun.sleep(5);
  const b = await saved('b.png', picture(63), LATE);
  const update = spyOn(app.store, 'updateRecord').mockImplementationOnce(() => { throw new Error('invented fault'); });
  try {
    const chat = start();
    await chat.catchUp();
    expect([raw.get(a.id).error, text(a.record), raw.get(b.id).error, text(b.record)]).toEqual(['data_media_extract_failed', null, null, WORDS]);
    expect(app.logger.list({ level: 'error' }).entries).toMatchObject([{ event: 'chat_file_not_read', data: { id: a.id, error: 'Error: invented fault' } }]);
    await chat.catchUp();
    expect(asked).toEqual(['a.png', 'b.png']);
  } finally { update.mockRestore(); }
}, 60_000);
