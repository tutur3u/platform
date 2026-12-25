import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, renameSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Workbook } from 'exceljs';
import { openApp } from '../src/app';
import { RawStore } from '../src/data/raw-store';
import { RAW_MAX_BYTES, RAW_MAX_TEXT } from '../src/data/raw-types';
import { extractDocument } from '../src/data/text-extract';
import type { ImportFiles } from '../src/mind/import-report';
import { asKept } from '../src/mind/moved-files';
import { cutOf, readShare, shareOf } from '../src/mind/read-share';
import type { Source } from '../src/mind/types';
import { ReadAgain } from '../src/read-again/service';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';
import { packedLast } from './slide-files';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** A table with more letters than Lumen reads of one file. */
const TABLE = `day,tide\n${Array.from({ length: 40_000 }, (_, day) => `${day},${day % 7} metres`).join('\n')}`;
const book = async (fill: (book: Workbook) => void) => { const made = new Workbook(); fill(made); return Buffer.from(await made.xlsx.writeBuffer()); };

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let folder: string;
beforeEach(() => {
  data = temporaryHome();
  app = openApp(join(data.home, 'lumen'), { keychain: memoryKeychain(), logsPath: ':memory:' });
  folder = join(data.home, 'papers');
  mkdirSync(folder);
});
afterEach(() => { app.close(); data.cleanup(); });
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })) as Promise<T>;
async function connected() {
  await call('POST', '/api/mind/sources', { paths: [folder] });
  await app.mind.run(true);
  return (await call<{ sources: Source[] }>('GET', '/api/mind/sources')).sources[0]!.id;
}
const row = (name: string) => app.db.query('SELECT record_id AS record, state, reason FROM mind_files WHERE path = ?').get(name) as { record: string; state: string; reason: string | null };

test('a file that is longer than what is read of it is given its own length, or none', async () => {
  expect(TABLE.length).toBeGreaterThan(RAW_MAX_TEXT);
  writeFileSync(join(folder, 'tides.csv'), TABLE);
  const wide = await book((made) => { const sheet = made.addWorksheet('Costs'); for (let at = 1; at <= 200; at += 1) sheet.addRow(Array.from({ length: 101 }, () => at)); });
  writeFileSync(join(folder, 'costs.xlsx'), wide);
  const source = await connected();
  expect(readShare(app.store, row('tides.csv').record)).toEqual({ read: 20_000, total: TABLE.length });
  // What was read of the workbook is counted, but not the columns behind it.
  expect(readShare(app.store, row('costs.xlsx').record)).toEqual({ read: 20_000, total: null });
  const { files } = await call<ImportFiles>('GET', `/api/mind/sources/${source}/found?state=cut`);
  expect(files.map(({ path, share }) => [path, share?.total]).sort()).toEqual([['costs.xlsx', null], ['tides.csv', TABLE.length]]);

  // From the version that did not count: read once more, and only the length changes.
  const { record } = row('tides.csv');
  const before = app.store.getRecord(record);
  app.db.run("UPDATE mind_files SET reason = 'mind_long' WHERE path = 'tides.csv'");
  await app.mind.run(true);
  expect(row('tides.csv')).toMatchObject({ state: 'done', reason: `mind_long:${TABLE.length}` });
  expect(app.store.getRecord(record)).toEqual(before);
}, 60_000);

/** A time that no other file is likely to have. */
const TIME = new Date(1_790_000_000_123);

test('a long file that an earlier version read keeps its record under a new name, and is given its own length', async () => {
  writeFileSync(join(folder, 'tides.csv'), TABLE);
  utimesSync(join(folder, 'tides.csv'), TIME, TIME);
  await connected();
  const { record } = row('tides.csv');
  app.db.run(`UPDATE mind_files SET reason = 'mind_long:${RAW_MAX_TEXT}'`);
  renameSync(join(folder, 'tides.csv'), join(folder, 'harbour.csv'));
  await app.mind.run(true);
  expect(row('harbour.csv')).toEqual({ record, state: 'done', reason: `mind_long:${TABLE.length}` });
  expect(app.store.listRecords('mind-library').records).toHaveLength(1);
}, 60_000);

test('a wide workbook that an earlier version read keeps its record and text under a new name, and "Read again" adds what was left out', async () => {
  const wide = await book((made) => {
    const sheet = made.addWorksheet('Costs');
    sheet.addRow(['Harbour', 'Crew', ...Array.from({ length: 148 }, (_, at) => `Column ${at + 3}`)]);
    for (let at = 1; at <= 200; at += 1) sheet.addRow(Array.from({ length: 150 }, () => at));
  });
  writeFileSync(join(folder, 'costs.xlsx'), wide);
  utimesSync(join(folder, 'costs.xlsx'), TIME, TIME);
  await connected();
  const { record } = row('costs.xlsx');
  const now = () => app.store.getRecord(record).data;
  const [line, ...sheets] = (await extractDocument(wide, XLSX)).text.split('\n\n');
  expect(line).toBe('Not read: the columns after the first 100 in "Costs"');
  expect(now().topics).toBe('Costs, Harbour, Crew');
  // As the version before left it: without the line, and what was read taken for all of it.
  const before = sheets.join('\n\n'), { textHash, reason } = asKept(before);
  expect(reason).toBe(`mind_long:${before.trim().length}`);
  app.store.updateRecord(record, { ...now(), text: before.slice(0, 20_000).trim() }, undefined, 'import');
  app.db.query('UPDATE mind_files SET text_hash = ?, reason = ?').run(textHash, reason);
  app.store.setSetting('files.reader', '3 1');

  const { text } = now();
  renameSync(join(folder, 'costs.xlsx'), join(folder, 'harbour.xlsx'));
  await app.mind.run(true);
  // Nobody asked for another text, so it waits. The wrong length is gone.
  for (let look = 0; look < 2; look += 1, await app.mind.run(true)) expect([row('harbour.xlsx'), now().text]).toEqual([{ record, state: 'done', reason: 'mind_long:0' }, text]);
  const again = new ReadAgain(app.store, new RawStore(join(data.home, 'lumen'), app.store));
  expect((await again.settled()).differ.files.map(({ name }) => name)).toEqual(['harbour.xlsx']);
  expect(await again.run()).toMatchObject({ read: 1, left: [] });
  expect(String(now().text)).toStartWith(`${line}\n\nCosts\nHarbour\tCrew\t`);
  expect(now().topics).toBe('Costs, Harbour, Crew');
  expect(readShare(app.store, record)).toEqual({ read: 20_000, total: null });
}, 60_000);

test('what a person wrote does not hide a length that is known, and a web page that is not read to its end has none', async () => {
  const notes = `Not read: the rest of the report\n\n${'Tide table. '.repeat(2_500)}End.`;
  writeFileSync(join(folder, 'notes.md'), notes);
  writeFileSync(join(folder, 'page.html'), `<html><head><title>Tides</title></head><body><article><p>${'Tide table. '.repeat(2_500)}</p></article>${' '.repeat(2 * 1024 * 1024)}<p>The end.</p></body></html>`);
  await connected();
  expect(['notes.md', 'page.html'].map((name) => readShare(app.store, row(name).record))).toEqual([{ read: 20_000, total: notes.length }, { read: 20_000, total: null }]);
}, 60_000);

test('the most that is read of a file is not taken for its length, also in what an earlier version wrote', () => {
  expect([400_000, 399_998, 360_000].map((n) => shareOf(`mind_long:${n}`))).toEqual(Array(3).fill({ read: 20_000, total: null }));
  expect([20_001, 85_000, 400_001, 5_000_000].map((n) => shareOf(`mind_long:${n}`)?.total)).toEqual([20_001, 85_000, 400_001, 5_000_000]);
  const text = 'Tide. '.repeat(5_000);
  expect([text, `(Pages not read completely: 201-205.)\n\n${text}`, `Not read: the columns after the first 100 in "Costs"\n\n${text}`, `Not read: Chapter 3 (damaged)\n\n${text}`, `Not read: 3 pictures without a description\n\n${text}`].map((item) => shareOf(cutOf(item))?.total))
    .toEqual([30_000, null, null, null, 30_044]);
  expect([cutOf('Tide.'), cutOf('x'.repeat(RAW_MAX_TEXT)), cutOf('x'.repeat(RAW_MAX_TEXT), 900_000)]).toEqual([null, 'mind_long:0', 'mind_long:900000']);
});

test('an Excel file says above its text which sheets, columns and cells were left out', async () => {
  const read = async (fill: (book: Workbook) => void) => (await extractDocument(await book(fill), XLSX)).text;
  const cells = (length: number, last: string) => [...Array.from({ length: length - 1 }, () => 'x'), last];
  // At each limit nothing is missing, and nothing is said.
  expect(await read((made) => { for (let at = 1; at <= 20; at += 1) made.addWorksheet(`Sheet ${at}`).addRow(at === 1 ? cells(100, 'y'.repeat(4_000)) : [at]); })).toStartWith('Sheet 1\nx\t');
  const over = await read((made) => {
    for (let at = 1; at <= 22; at += 1) made.addWorksheet(`Sheet ${at}`).addRow(at === 2 || at === 3 ? cells(101, 'far') : at === 4 ? ['y'.repeat(4_001)] : [`cell ${at}`]);
  });
  expect(over.split('\n\n')[0]).toBe('Not read: the sheets after the first 20 (2 more), the columns after the first 100 in "Sheet 2" and "Sheet 3", the rest of 1 cell with more than 4,000 characters');
  expect(over).toContain('\n\nSheet 1\ncell 1\n');
  for (const gone of ['far', 'cell 21', 'y'.repeat(4_001)]) expect(over).not.toContain(gone);
  const long = await read((made) => { const sheet = made.addWorksheet('Tides'); for (let at = 0; at < 120; at += 1) sheet.addRow(['y'.repeat(4_000)]); });
  expect(long).toStartWith('Not read: the end of the file, which is too long\n\nTides\n');
  expect(long).toHaveLength(RAW_MAX_TEXT);
}, 60_000);

test('an Office file that is only large once it is unpacked has a reason of its own, also when an earlier version read it', async () => {
  const bomb = packedLast({ 'word/document.xml': 'x', 'word/large.xml': Buffer.alloc(70 * 1024 * 1024, 32) });
  expect(bomb.length).toBeLessThan(RAW_MAX_BYTES);
  writeFileSync(join(folder, 'minutes.docx'), bomb);
  writeFileSync(join(folder, 'large.txt'), 'x');
  truncateSync(join(folder, 'large.txt'), RAW_MAX_BYTES + 1);
  await connected();
  expect([row('minutes.docx'), row('large.txt')]).toMatchObject([{ state: 'failed', reason: 'data_file_unpacks' }, { state: 'skipped', reason: 'data_size' }]);
  app.db.run("UPDATE mind_files SET reason = 'data_size' WHERE path = 'minutes.docx'");
  await app.mind.run(true);
  expect(row('minutes.docx')).toMatchObject({ state: 'failed', reason: 'data_file_unpacks' });
  // Looked at once, and not at every look.
  await app.mind.run(true);
  expect(app.mind.status().lastPass).toMatchObject({ read: 0 });
  await expect(call('POST', '/api/mind/files', { name: 'minutes.docx', data: bomb.toString('base64') })).rejects.toMatchObject({ code: 'data_file_unpacks' });
}, 60_000);
