import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { AddedOriginal } from '../src/chat-files/types';
import { pageReader } from '../src/data/picture-words';
import { RawStore } from '../src/data/raw-store';
import { PDF_READER, READER, ReadAgain } from '../src/read-again/service';
import type { AgainState } from '../src/read-again/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';
import { says } from './pdf-files';
import { scan, sheet } from './scan-files';

// Linux leaves these tests out. A release stops unless each of them is named in scripts/lumen-release/skipped-tests.json.
const mac = test.skipIf(!pageReader());
const TYPED = 'The harbour opens at seven in the morning';
const [mixed, whole, blank, bare] = [scan([says(TYPED), sheet]), scan([says(TYPED)]), scan([says(TYPED), '']), scan([sheet])];
let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); files = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });

const again = () => new ReadAgain(app.store, new RawStore(data.home, app.store), () => app.mind.settings().running);
const names = ({ differ, edited, away }: AgainState) => [differ, edited, away].map((list) => list.files.map(({ name }) => name).sort());
const text = (id: string) => String(app.store.getRecord(id).data.text ?? '');
const recordOf = (path: string) => (app.db.query('SELECT record_id AS id FROM mind_files WHERE path = ?').get(path) as { id: string }).id;
const remembered = () => app.store.getSetting('files.reader.scans');
async function connect(content: Record<string, Uint8Array>) {
  const root = join(realpathSync(files.home), 'Papers');
  mkdirSync(root);
  for (const [name, bytes] of Object.entries(content)) writeFileSync(join(root, name), bytes);
  await app.mind.sources.connect([root], true);
  await app.mind.sources.scan(new AbortController().signal, () => {});
  // As an earlier version left them: only what is typed, and nothing about the other pages.
  for (const path of Object.keys(content)) {
    app.store.updateRecord(recordOf(path), { ...app.store.getRecord(recordOf(path)).data, text: TYPED }, undefined, 'import');
    app.db.query('UPDATE mind_files SET text_hash = ?, updated_at = 1 WHERE path = ?').run(createHash('sha256').update(TYPED).digest('hex'), path);
  }
  return app.mind.sources.list()[0]!.id;
}
const add = (name: string, bytes: Uint8Array) => dispatch(app.routes, new Request('http://localhost/api/chat-files', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, data: Buffer.from(bytes).toString('base64'), locale: 'en' }) })) as Promise<AddedOriginal>;
function olderChat({ original }: AddedOriginal) {
  app.store.updateRecord(original.record, { ...app.store.getRecord(original.record).data, text: '' }, undefined, 'import');
  app.db.query("UPDATE raw_extracts SET text = NULL, error = 'data_empty_text', recorded_at = 1 WHERE raw_id = ?").run(original.id);
}

mac('PDFs whose scanned pages an earlier version left out are found without a write, read when asked, and taken back', async () => {
  await connect({ 'mixed.pdf': mixed, 'whole.pdf': whole, 'blank.pdf': blank, 'mine.pdf': scan([says(TYPED), sheet, '']) });
  const chat = await add('scan.pdf', bare);
  olderChat(chat);
  const mine = recordOf('mine.pdf');
  app.store.updateRecord(mine, { ...app.store.getRecord(mine).data, text: 'My own words' });
  const stored = () => JSON.stringify(['records', 'record_versions', 'mind_files', 'raw_extracts'].map((table) => app.db.query(`SELECT * FROM ${table}`).all()));
  const before = stored(), work = again();
  expect(names(await work.settled())).toEqual([['blank.pdf', 'mixed.pdf', 'scan.pdf'], ['mine.pdf'], []]);
  expect(stored()).toBe(before);

  const done = await work.run();
  expect(done).toMatchObject({ read: 2, more: 0, left: [{ name: 'blank.pdf', why: 'same' }] });
  expect(text(recordOf('mixed.pdf'))).toStartWith(`${TYPED}\n\n(Page 2: text read from the picture`);
  expect(text(chat.original.record).normalize('NFC')).toContain('Phạm Khuyến');
  expect([text(recordOf('blank.pdf')), text(mine)]).toEqual([TYPED, 'My own words']);
  // Also the one without words was looked at, so none of them is offered again.
  expect(names(await again().settled())).toEqual([[], ['mine.pdf'], []]);

  expect(work.undo(done.undo)).toEqual({ back: 2, lost: 0 });
  expect([text(recordOf('mixed.pdf')), text(chat.original.record)]).toEqual([TYPED, '']);
}, 240_000);

mac('when no PDF has pages that were left out, they are not all opened again at the next start', async () => {
  await connect({ 'whole.pdf': whole });
  expect(remembered()).toMatch(new RegExp(`^${PDF_READER} \\d{13}$`));
  expect(names(await again().settled())).toEqual([[], [], []]);
  expect(remembered()).toBe(`${PDF_READER} 0`);
}, 60_000);

mac('a PDF whose scanned pages were read is not offered once more because other files are read in another way now', async () => {
  await connect({ 'mixed.pdf': mixed });
  // As 0.7.0 leaves it, once none is left whose pages were not read.
  app.store.setSetting('files.reader', '3 1');
  app.store.setSetting('files.reader.scans', '3 0');
  expect(names(await again().settled())).toEqual([[], [], []]);
  expect(app.store.getSetting('files.reader')).toMatch(new RegExp(`^${READER} \\d{13}$`));
  expect(remembered()).toBe('3 0');
}, 60_000);

mac('a folder that is paused, or whose pictures are not to be read, keeps its PDFs closed', async () => {
  const id = await connect({ 'mixed.pdf': mixed });
  app.mind.sources.pause(id, true);
  expect(await again().settled()).toMatchObject({ differ: { n: 0 }, paused: 1 });
  // It was not looked at, so it is not forgotten.
  expect(remembered()).not.toBe(`${PDF_READER} 0`);
  app.mind.sources.seePictures(id, false);
  expect(await again().settled()).toMatchObject({ differ: { n: 0 }, paused: 0 });
  app.mind.sources.pause(id, false);
  // As before anything was looked at, so that only the switch keeps it closed.
  app.store.setSetting('files.reader.scans', null);
  expect(await again().settled()).toMatchObject({ differ: { n: 0 }, paused: 0 });
}, 60_000);

mac('a scan in the chat is offered when it is added again, and reads itself then', async () => {
  const first = await add('scan.pdf', bare);
  expect(await add('scan.pdf', bare)).not.toHaveProperty('older');
  olderChat(first);
  const { original, older } = await add('scan.pdf', bare);
  expect([original.record, older, text(original.record)]).toEqual([first.original.record, true, '']);
  expect(await again().run([original.id])).toMatchObject({ read: 1, left: [] });
  expect(text(original.record).normalize('NFC')).toContain('Phạm Khuyến');
}, 120_000);

mac('switched off while one PDF is read again, the others stay closed', async () => {
  const source = await connect({ '1.pdf': mixed, '2.pdf': scan([says(TYPED), sheet, '']), '3.pdf': scan([says(TYPED), sheet, '', '']) });
  const work = again(), real = Bun.spawn;
  expect(names(await work.settled())).toEqual([['1.pdf', '2.pdf', '3.pdf'], [], []]);
  let seen = 0;
  const spy = spyOn(Bun, 'spawn').mockImplementation(((command: string[], options: object) => {
    if (command.includes('/usr/bin/osascript') && !seen++) app.mind.sources.seePictures(source, false);
    return real(command, options);
  }) as typeof Bun.spawn);
  try { await work.run(); } finally { spy.mockRestore(); }
  expect([seen, text(recordOf('2.pdf')), text(recordOf('3.pdf'))]).toEqual([1, TYPED, TYPED]);
}, 240_000);
