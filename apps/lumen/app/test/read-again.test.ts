import { afterEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp } from '../src/app';
import type { AddedOriginal } from '../src/chat-files/types';
import type { ErasePlan } from '../src/data/erase-types';
import { HistoryStore } from '../src/data/history';
import { RawStore } from '../src/data/raw-store';
import { LIMITS } from '../src/domain/fields';
import { fileTopics } from '../src/mind/file-topics';
import { topics } from '../src/mind/terms';
import { LIBRARY } from '../src/mind/types';
import { ReadAgain } from '../src/read-again/service';
import type { AgainDone, AgainState } from '../src/read-again/types';
import { dispatch } from '../src/server/router';
import { answersWhenRead } from './answers-when-read';
import { memoryKeychain, temporaryHome } from './helpers';
import { datedWorkbook, says, wordFile, workbook } from './office-files';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const OLD = 'Costs\nThu Dec 24 2026 01:30:00 GMT+0700 (Indochina Time)';
const NEW = 'Costs\n2026-12-23 18:30';
const visit = datedWorkbook([[46_379.770833333336, 'dd/mm/yyyy hh:mm']]);

function setup() {
  const { home, cleanup: remove } = temporaryHome();
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'lumen-again-')));
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  const raw = new RawStore(home, app.store), history = new HistoryStore(app.store);
  cleanup.push(remove, () => rmSync(folder, { recursive: true, force: true }), app.close);
  const call = <T>(path: string, method = 'GET', body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })) as Promise<T>;
  const data = (id: string) => app.store.getRecord(id).data;
  const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});
  const recordOf = (path: string) => (app.db.query('SELECT record_id AS id FROM mind_files WHERE path LIKE ?').get(`%${path}`) as { id: string }).id;
  /** As an older version left it: another text, remembered as the one from the file. */
  const older = (id: string, text: string, more: object = {}) => {
    app.store.updateRecord(id, { ...data(id), text, ...more }, undefined, 'import');
    app.db.query('UPDATE mind_files SET text_hash = ?, updated_at = 1 WHERE record_id = ?').run(sha(text), id);
  };
  const connect = async (files: Record<string, Uint8Array>) => {
    for (const [name, bytes] of Object.entries(files)) writeFileSync(join(folder, name), bytes);
    await app.mind.sources.connect([folder]);
    await scan();
  };
  const add = (name: string, bytes: Uint8Array) => call<AddedOriginal>('/api/chat-files', 'POST', { name, data: base64(bytes), locale: 'en' });
  const olderChat = ({ original }: AddedOriginal, text: string) => {
    app.store.updateRecord(original.record, { ...data(original.record), text: text.slice(0, LIMITS.longtext).trim() }, undefined, 'import');
    app.db.query('UPDATE raw_extracts SET text = ?, recorded_at = 1 WHERE raw_id = ?').run(text, original.id);
  };
  /** Everything that comparing must leave alone. */
  const stored = () => JSON.stringify(['records', 'record_versions', 'mind_files', 'raw_inputs', 'raw_extracts', 'record_relationships'].map((table) => app.db.query(`SELECT * FROM ${table}`).all()));
  const erase = async (id: string) => { const { token } = await call<ErasePlan>(`/api/records/${id}/erase`); await call(`/api/records/${id}/erase`, 'POST', { token, confirm: true }); };
  return { app, folder, raw, history, call, data, scan, recordOf, older, connect, add, olderChat, stored, erase, again: (most?: number) => new ReadAgain(app.store, raw, () => app.mind.settings().running, undefined, most) };
}
const names = ({ differ, edited, away }: AgainState) => [differ, edited, away].map(({ files }) => files.map(({ name }) => name).sort());

test('files of a folder with a text from an older version are found without a write, read again when asked, and taken back', async () => {
  const { app, call, history, data, scan, recordOf, older, connect, stored, again } = setup();
  await connect({ 'visit.xlsx': visit, 'right.xlsx': datedWorkbook([[7, 'yyyy-mm-dd']]), 'letter.docx': wordFile(says('Dear Linh')), 'mine.docx': wordFile(says('Rent is due')), 'note.txt': Buffer.from('plain') });
  const [visitId, mine, letter] = ['visit.xlsx', 'mine.docx', 'letter.docx'].map(recordOf) as [string, string, string];
  // Read by this version, so nobody looks at them.
  expect(names(await again().settled())).toEqual([[], [], []]);
  older(visitId, OLD, { tags: 'health' });
  older(recordOf('right.xlsx'), String(data(recordOf('right.xlsx')).text));
  older(letter, 'Dear');
  older(mine, 'Rent');
  app.store.updateRecord(mine, { ...data(mine), text: 'Rent, and my own words' });
  const other = app.store.createRecords('default-notes', [{ title: 'Dentist' }], 'user')[0]!;
  await call('/api/relationships', 'POST', { sourceId: other.id, targetId: visitId, label: 'About' });
  const links = app.db.query('SELECT * FROM record_relationships').all();
  const before = stored(), work = again();
  expect(names(await work.settled())).toEqual([['letter.docx', 'visit.xlsx'], ['mine.docx'], []]);
  expect(work.state().differ.files.find(({ name }) => name === 'visit.xlsx')).toMatchObject({ record: { id: visitId, collectionId: LIBRARY }, kind: 'sheet' });
  expect(stored()).toBe(before);

  const kept = data(visitId), done = await work.run();
  expect(done).toMatchObject({ read: 2, more: 0, left: [] });
  expect(data(visitId)).toEqual({ ...kept, text: NEW, ...(kept.topics !== data(visitId).topics && { topics: data(visitId).topics }) });
  expect(data(letter).text).toBe('Dear Linh');
  expect(data(mine).text).toBe('Rent, and my own words');
  expect(app.db.query('SELECT * FROM record_relationships').all()).toEqual(links);
  expect(history.list(visitId).versions.map((version) => version.data.text).slice(0, 2)).toEqual([NEW, OLD]);
  expect(names(work.state())).toEqual([[], ['mine.docx'], []]);
  // The next look at the folder takes nothing back and reads nothing again.
  await scan();
  expect(data(visitId).text).toBe(NEW);

  // One of the two was changed since, and that change wins over Undo.
  app.store.updateRecord(letter, { ...data(letter), title: 'Letter to Linh' });
  expect(work.undo(done.undo)).toEqual({ back: 1, lost: 1 });
  expect(data(visitId)).toEqual(kept);
  expect(data(letter)).toMatchObject({ title: 'Letter to Linh', text: 'Dear Linh' });
  expect(app.db.query('SELECT * FROM record_relationships').all()).toEqual(links);
  // Who took it back is not asked again.
  expect((await again().settled()).differ.n).toBe(0);
  expect(work.undo(done.undo)).toEqual({ back: 0, lost: 2 });
}, 60_000);

test('a file that cannot be written keeps its text, and the others are read and can be taken back', async () => {
  const { app, data, history, recordOf, older, connect, again } = setup();
  await connect({ 'a.xlsx': visit, 'b.xlsx': visit, 'c.xlsx': visit });
  const [a, b, c] = ['a.xlsx', 'b.xlsx', 'c.xlsx'].map(recordOf) as [string, string, string];
  for (const id of [a, b, c]) older(id, OLD);
  const work = again();
  await work.settled();
  app.db.run(`CREATE TRIGGER full BEFORE UPDATE ON records WHEN old.id = '${b}' BEGIN SELECT RAISE(ABORT, 'disk is full'); END`);
  const [versions, remembered] = [history.list(b).versions.length, () => (app.db.query('SELECT text_hash AS hash FROM mind_files WHERE record_id = ?').get(b) as { hash: string }).hash];
  const done = await work.run();
  expect(done).toMatchObject({ read: 2, more: 0, left: [{ name: 'b.xlsx', why: 'failed' }] });
  expect(done.undo.map(({ record }) => record).sort()).toEqual([a, c].sort());
  expect([a, b, c].map((id) => data(id).text)).toEqual([NEW, OLD, NEW]);
  // Nothing of it was written half, so it is found again after the next start.
  expect([history.list(b).versions.length, remembered()]).toEqual([versions, sha(OLD)]);
  expect(names(await again().settled())).toEqual([['b.xlsx'], [], []]);
  expect(work.undo(done.undo)).toEqual({ back: 2, lost: 0 });
  expect([a, b, c].map((id) => data(id).text)).toEqual([OLD, OLD, OLD]);
}, 60_000);

test('a file that was changed, deleted or lost since keeps what Lumen has', async () => {
  const { app, folder, data, recordOf, older, connect, again } = setup();
  await connect({ 'gone.xlsx': visit, 'changed.xlsx': visit, 'deleted.xlsx': visit, 'late.xlsx': visit, 'edited.xlsx': visit, 'broken.docx': wordFile(says('Hello')) });
  const id = Object.fromEntries(['gone.xlsx', 'changed.xlsx', 'deleted.xlsx', 'late.xlsx', 'edited.xlsx', 'broken.docx'].map((name) => [name, recordOf(name)]));
  for (const each of Object.values(id)) older(each, OLD);
  rmSync(join(folder, 'gone.xlsx'));
  // Its own next scan reads this one, as for every changed file.
  writeFileSync(join(folder, 'changed.xlsx'), datedWorkbook([[8, 'yyyy-mm-dd'], [9, 'yyyy-mm-dd']]));
  // Another content behind the same size and time cannot be read as Word.
  const { size, mtime } = statSync(join(folder, 'broken.docx'));
  writeFileSync(join(folder, 'broken.docx'), Buffer.alloc(size, 7));
  utimesSync(join(folder, 'broken.docx'), mtime, mtime);
  app.db.query("UPDATE mind_files SET mtime = ? WHERE path = 'broken.docx'").run(statSync(join(folder, 'broken.docx')).mtimeMs);
  app.store.deleteRecord(id['deleted.xlsx']!);
  const work = again();
  expect(names(await work.settled())).toEqual([['edited.xlsx', 'late.xlsx'], [], ['broken.docx', 'gone.xlsx']]);
  // Between the look and the click.
  app.store.deleteRecord(id['late.xlsx']!);
  app.store.updateRecord(id['edited.xlsx']!, { ...data(id['edited.xlsx']!), text: 'My words' });
  expect(work.state().differ.n).toBe(1);
  expect(await work.run()).toEqual({ read: 0, more: 0, undo: [], left: [{ name: 'edited.xlsx', why: 'edited' }] });
  expect(data(id['edited.xlsx']!).text).toBe('My words');
  for (const name of ['gone.xlsx', 'changed.xlsx', 'broken.docx']) expect(data(id[name]!).text).toBe(OLD);
  expect(app.db.query('SELECT count(*) AS n FROM records WHERE deleted = 1').get()).toEqual({ n: 2 });
}, 60_000);

test('a file in the chat is offered when it is added again, and deleting it for good removes both texts', async () => {
  const { app, call, data, add, olderChat, erase, again, raw, history } = setup();
  const long = wordFile(says('Clause. '.repeat(4_000)) + says('The last clause'));
  const [first, book] = [await add('visit.xlsx', visit), await add('contract.docx', long)];
  expect(first.older).toBeUndefined();
  expect((await add('visit.xlsx', visit)).older).toBeUndefined();
  olderChat(first, OLD);
  // A record holds the beginning, and what is missing at the end counts too.
  const whole = raw.detail(book.original.id).text!;
  expect(whole.length).toBeGreaterThan(LIMITS.longtext);
  olderChat(book, whole.replace(/\s*The last clause$/, ''));
  expect(await add('visit.xlsx', visit)).toMatchObject({ existed: true, older: true });
  const both = await again().settled();
  expect(names(both)).toEqual([['contract.docx', 'visit.xlsx'], [], []]);
  // What is behind the part a record holds is in no history, and that is known before anybody presses.
  expect([both.final, both.differ.files.map(({ name, final }) => [name, final])]).toEqual([1, [['visit.xlsx', undefined], ['contract.docx', true]]]);
  expect(await add('contract.docx', long)).toMatchObject({ older: true, final: true });
  expect((await add('visit.xlsx', visit)).final).toBeUndefined();

  // Only the one that was named.
  const done = await call<AgainDone>('/api/read-again', 'POST', { ids: [first.original.id] });
  expect(done).toMatchObject({ read: 1, left: [] });
  expect(data(first.original.record).text).toBe(NEW);
  expect(raw.detail(first.original.id).text).toBe(NEW);
  expect((await add('visit.xlsx', visit)).older).toBeUndefined();
  expect(raw.detail(book.original.id).text).not.toContain('The last clause');
  // Its record keeps its text, so there is nothing to take back there.
  const versions = history.list(book.original.record).versions.length;
  expect(await again().run([book.original.id])).toEqual({ read: 1, more: 0, undo: [], left: [] });
  expect(raw.detail(book.original.id).text).toBe(whole);
  expect(history.list(book.original.record).versions.length).toBe(versions);

  expect(await call<object>('/api/read-again/undo', 'POST', { items: done.undo })).toEqual({ back: 1, lost: 0 });
  expect(data(first.original.record).text).toBe(OLD);
  await erase(first.original.record);
  for (const table of ['records', 'record_versions', 'raw_inputs', 'raw_extracts', 'mind_events']) {
    const rows = JSON.stringify(app.db.query(`SELECT * FROM ${table}`).all());
    expect(rows).not.toContain('Indochina');
    expect(rows).not.toContain('2026-12-23 18:30');
  }
  // An undo from before cannot bring it back.
  expect(await call<object>('/api/read-again/undo', 'POST', { items: done.undo })).toEqual({ back: 0, lost: 1 });
  for (const body of [{ ids: [] }, { ids: ['x'], more: 1 }, { ids: Array(21).fill('x') }]) await expect(call('/api/read-again', 'POST', body)).rejects.toMatchObject({ code: 'invalid_request' });
}, 60_000);

test('a long file that also changed at its start has only that part in Undo, and says so before', async () => {
  const { data, add, olderChat, again, raw } = setup();
  const book = await add('contract.docx', wordFile(says('Clause. '.repeat(4_000)) + says('The last clause')));
  const whole = raw.detail(book.original.id).text!;
  const old = `Old ${whole.replace(/The last clause$/, 'An old end')}`;
  olderChat(book, old);
  const work = again();
  expect(await work.settled()).toMatchObject({ final: 1, differ: { n: 1 } });
  const { undo } = await work.run();
  expect(work.undo(undo)).toEqual({ back: 1, lost: 0 });
  expect(data(book.original.record).text).toBe(old.slice(0, LIMITS.longtext).trim());
  expect(raw.detail(book.original.id).text).toBe(whole);
  // One that was short before is in the history as a whole.
  const other = await add('other.docx', wordFile(says('Rule. '.repeat(4_000))));
  olderChat(other, 'Rule.');
  expect((await again().settled()).differ.files.find(({ name }) => name === 'other.docx')?.final).toBeUndefined();
}, 60_000);

test('files of a paused source are not opened, only counted, and looked at once it goes on', async () => {
  const { app, data, recordOf, older, connect, again } = setup();
  await connect({ 'visit.xlsx': visit, 'gone.xlsx': visit, 'note.txt': Buffer.from('plain') });
  for (const name of ['visit.xlsx', 'gone.xlsx']) older(recordOf(name), OLD);
  app.store.deleteRecord(recordOf('gone.xlsx'));
  const { id } = app.db.query("SELECT id FROM mind_sources WHERE kind = 'folder'").get() as { id: string };
  app.mind.sources.pause(id, true);
  const work = again();
  expect(await work.settled()).toEqual({ looking: false, differ: { n: 0, files: [] }, edited: { n: 0, files: [] }, away: { n: 0, files: [] }, final: 0, paused: 1 });
  // Also when it is named, or was found before the pause.
  expect(await work.run([`${id}/visit.xlsx`])).toEqual({ read: 0, more: 0, undo: [], left: [] });
  app.mind.sources.pause(id, false);
  expect(await work.settled()).toMatchObject({ differ: { n: 1 }, paused: 0 });
  app.mind.sources.pause(id, true);
  expect(await work.run()).toMatchObject({ read: 0, undo: [] });
  expect(data(recordOf('visit.xlsx')).text).toBe(OLD);
  app.mind.sources.pause(id, false);
  expect(await work.settled()).toMatchObject({ differ: { n: 1 }, paused: 0 });
  expect(await work.run()).toMatchObject({ read: 1 });
  expect(data(recordOf('visit.xlsx')).text).toBe(NEW);
}, 60_000);

test('counting a long file does not hide its older text, and reading it again keeps the count', async () => {
  const { app, data, scan, recordOf, older, connect, again } = setup();
  await connect({ 'contract.docx': wordFile(says('Clause. '.repeat(4_000))) });
  const id = recordOf('contract.docx'), right = String(data(id).text);
  const row = () => app.db.query('SELECT state, reason, updated_at AS at FROM mind_files WHERE record_id = ?').get(id) as { state: string; reason: string; at: number };
  const reason = () => row().reason;
  const counted = reason();
  expect(counted).toMatch(/^mind_long:\d{5}$/);
  older(id, `Old ${right}`.slice(0, LIMITS.longtext).trim());
  app.db.query("UPDATE mind_files SET reason = 'mind_long' WHERE record_id = ?").run(id);
  // Quitting while it is counted leaves it as it was.
  const quit = new AbortController();
  let during = '';
  await app.mind.sources.scan(quit.signal, () => { setTimeout(() => { during = reason(); quit.abort(); }, 0); }).catch(() => {});
  expect([during, row()]).toEqual(['data_file_stopped', { state: 'done', reason: 'mind_long', at: 1 }]);
  await scan();
  expect(row()).toEqual({ state: 'done', reason: counted, at: 1 });
  expect(data(id).text).toStartWith('Old ');
  const work = again();
  expect((await work.settled()).differ.n).toBe(1);
  expect(await work.run()).toMatchObject({ read: 1, left: [] });
  expect([data(id).text, reason()]).toEqual([right, counted]);
}, 60_000);

test('while Autopilot is paused nothing is opened, and what waits is there once it goes on', async () => {
  const { app, call, data, recordOf, older, connect, stored, again } = setup();
  await connect({ 'one.xlsx': visit, 'two.xlsx': visit, 'three.xlsx': visit });
  const ids = ['one.xlsx', 'three.xlsx', 'two.xlsx'].map(recordOf) as [string, string, string];
  for (const id of ids) older(id, OLD);
  app.mind.configure({ running: false });
  const work = again(), before = stored();
  expect(await work.settled()).toMatchObject({ looking: false, differ: { n: 0 } });
  await expect(work.run()).rejects.toMatchObject({ code: 'again_paused' });
  await expect(call('/api/read-again', 'POST', {})).rejects.toMatchObject({ code: 'again_paused', status: 409 });
  app.mind.configure({ running: true });
  expect((await work.settled()).differ.n).toBe(3);
  app.mind.configure({ running: false });
  await expect(work.run()).rejects.toMatchObject({ code: 'again_paused' });
  expect(stored()).toBe(before);
  // Paused after the first of three: that one is told and can be taken back.
  app.mind.configure({ running: true });
  const words = work['words'].bind(work);
  work['words'] = async (...values) => { const text = await words(...values); app.mind.configure({ running: false }); return text; };
  const done = await work.run();
  expect(done).toMatchObject({ read: 1, more: 2, left: [] });
  expect(ids.map((id) => data(id).text)).toEqual([NEW, OLD, OLD]);
  await expect(work.run()).rejects.toMatchObject({ code: 'again_paused' });
  expect(work.state().differ.n).toBe(2);
  // Taking back opens no file.
  expect(work.undo(done.undo)).toEqual({ back: 1, lost: 0 });
}, 60_000);

test('a source that is paused in the middle of a step keeps the rest of its files closed', async () => {
  const { app, data, recordOf, older, connect, again } = setup();
  await connect({ 'one.xlsx': visit, 'two.xlsx': visit });
  const [one, two] = [recordOf('one.xlsx'), recordOf('two.xlsx')];
  for (const id of [one, two]) older(id, OLD);
  const { id } = app.db.query("SELECT id FROM mind_sources WHERE kind = 'folder'").get() as { id: string };
  const work = again();
  expect((await work.settled()).differ.n).toBe(2);
  const words = work['words'].bind(work);
  work['words'] = async (...values) => { const text = await words(...values); app.mind.sources.pause(id, true); return text; };
  expect(await work.run()).toMatchObject({ read: 1, left: [] });
  expect([data(one).text, data(two).text]).toEqual([NEW, OLD]);
  expect(await work.settled()).toMatchObject({ differ: { n: 0 }, paused: 1 });
  work['words'] = words;
  app.mind.sources.pause(id, false);
  expect((await work.settled()).differ.n).toBe(1);
}, 60_000);

test('a source that is paused and goes on again while Lumen looks loses no file', async () => {
  const { app, recordOf, older, connect, again } = setup();
  await connect({ 'one.xlsx': visit, 'two.xlsx': visit, 'three.xlsx': visit });
  for (const name of ['one.xlsx', 'two.xlsx', 'three.xlsx']) older(recordOf(name), OLD);
  const { id } = app.db.query("SELECT id FROM mind_sources WHERE kind = 'folder'").get() as { id: string };
  const work = again(), words = work['words'].bind(work), original = work['originals'].bind(work);
  // Paused after the first file, and on again when the look is over.
  let first = true;
  work['words'] = async (...values) => { const text = await words(...values); if (first) app.mind.sources.pause(id, true); first = false; return text; };
  work['originals'] = async function* (...values) { yield* original(...values); app.mind.sources.pause(id, false); };
  expect(await work.settled()).toMatchObject({ looking: true, paused: 0 });
  expect((await work.settled()).differ.n).toBe(3);
}, 60_000);

test('topics that Lumen found are found again as for a new file, and never name a person', async () => {
  const { app, data, recordOf, older, connect, again } = setup();
  const words = 'Harbour lease with Linh. Harbour lease signed by Linh. Harbour lease kept by Linh.';
  const text = (at: string, value: string) => `<c r="${at}" t="inlineStr"><is><t>${value}</t></is></c>`;
  const table = workbook('A1', 1, '', [['Furniture', 'Price'], ['Blue lamp', 'cheap'], ['Blue lamp', 'cheap'], ['Blue lamp', 'cheap']].map(([a, b], at) => `<row r="${at + 1}">${text(`A${at + 1}`, a!)}${text(`B${at + 1}`, b!)}</row>`).join(''));
  await connect({ 'lease.docx': wordFile(says(words)), 'mine.docx': wordFile(says(words)), 'costs.xlsx': table });
  app.store.createRecords('default-contacts', [{ name: 'Linh' }], 'user');
  const [lease, mine, costs] = ['lease.docx', 'mine.docx', 'costs.xlsx'].map(recordOf) as [string, string, string];
  older(costs, 'Blue lamp\nBlue lamp', { topics: topics('Blue lamp\nBlue lamp').join(', ') });
  const old = 'Linh pays. Linh signs.';
  older(lease, old, { topics: topics(old).join(', ') });
  older(mine, old, { topics: 'My flat' });
  expect(topics(old).join()).toContain('Linh');
  const work = again();
  expect((await work.settled()).differ.n).toBe(3);
  expect(await work.run()).toMatchObject({ read: 3 });
  expect(String(data(costs).topics)).toContain('Furniture');
  expect(String(data(costs).topics)).not.toContain('lamp');
  expect(String(data(lease).topics)).toContain('Harbour lease');
  expect(String(data(lease).topics)).not.toContain('Linh');
  expect(data(mine).topics).toBe('My flat');
}, 60_000);

test('a file that the look at its folder opens at the same moment is left to it', async () => {
  const { app, data, recordOf, older, connect, again } = setup();
  await connect({ 'visit.xlsx': visit });
  const id = recordOf('visit.xlsx');
  older(id, OLD);
  const work = again();
  expect((await work.settled()).differ.n).toBe(1);
  const words = work['words'].bind(work);
  work['words'] = async (...values) => {
    app.db.query("UPDATE mind_files SET state = 'failed', reason = 'data_file_stopped' WHERE record_id = ?").run(id);
    return words(...values);
  };
  expect(await work.run()).toEqual({ read: 0, more: 0, undo: [], left: [{ name: 'visit.xlsx', why: 'failed' }] });
  expect(data(id).text).toBe(OLD);
}, 60_000);

test('a long file that gives a short text now is not rewritten by counting it', async () => {
  const { app, data, scan, recordOf, older, connect, again } = setup();
  await connect({ 'letter.docx': wordFile(says('Dear Linh')) });
  const id = recordOf('letter.docx'), old = 'Old line. '.repeat(3_000).slice(0, LIMITS.longtext).trim();
  older(id, old);
  app.db.query("UPDATE mind_files SET reason = 'mind_long' WHERE record_id = ?").run(id);
  await scan();
  expect(data(id).text).toBe(old);
  const work = again();
  expect((await work.settled()).differ.n).toBe(1);
  await work.run();
  expect(data(id).text).toBe('Dear Linh');
  expect(app.db.query('SELECT state, reason FROM mind_files WHERE record_id = ?').get(id)).toEqual({ state: 'done', reason: null });
}, 60_000);

test('another file in the place of one that was let in is not opened, also with the same size and time', async () => {
  const { app, folder, recordOf, older, connect, stored, again } = setup();
  const place = join(folder, 'passwords.xlsx');
  cleanup.push(answersWhenRead());
  await connect({ 'passwords.xlsx': visit });
  const { id } = app.db.query('SELECT id FROM mind_sources').get() as { id: string };
  await app.mind.allow(id, 'passwords.xlsx', true);
  older(recordOf('passwords.xlsx'), OLD);
  expect(names(await again().settled())).toEqual([['passwords.xlsx'], [], []]);
  const { atime, mtime } = statSync(place);
  writeFileSync(join(folder, 'new'), visit);
  utimesSync(join(folder, 'new'), atime, mtime);
  renameSync(join(folder, 'new'), place);
  app.db.query('UPDATE mind_files SET mtime = ?').run(Math.trunc(statSync(place).mtimeMs));
  const before = stored(), work = again();
  expect(names(await work.settled())).toEqual([[], [], []]);
  expect(await work.run([`${id}/passwords.xlsx`])).toMatchObject({ read: 0 });
  expect(stored()).toBe(before);
}, 60_000);

test('a file whose name says that it may hold passwords is not opened', async () => {
  const { app, data, recordOf, older, connect, again } = setup();
  await connect({ 'visit.xlsx': visit });
  const { id } = app.db.query("SELECT id FROM mind_sources WHERE kind = 'folder'").get() as { id: string };
  const record = recordOf('visit.xlsx');
  older(record, OLD);
  app.db.query("UPDATE mind_files SET path = 'passwords.xlsx' WHERE record_id = ?").run(record);
  const work = again();
  expect(names(await work.settled())).toEqual([[], [], []]);
  expect(await work.run([`${id}/passwords.xlsx`])).toEqual({ read: 0, more: 0, undo: [], left: [] });
  expect(data(record).text).toBe(OLD);
}, 60_000);

test('many files go in steps, and a file without an original is named only when its dates are wrong for certain', async () => {
  const { app, call, data, recordOf, older, connect, again } = setup();
  await connect(Object.fromEntries(Array.from({ length: 5 }, (_, n) => [`day-${n}.xlsx`, visit])));
  for (const { id } of app.db.query('SELECT record_id AS id FROM mind_files').all() as { id: string }[]) older(id, OLD);
  // Lumen keeps no originals of a dropped folder.
  await call('/api/mind/files', 'POST', { name: 'dropped.xlsx', data: base64(visit), folder: 'Harbour/dropped.xlsx' });
  await call('/api/mind/files', 'POST', { name: 'dropped.docx', data: base64(wordFile(says('Hello'))), folder: 'Harbour/dropped.docx' });
  for (const name of ['dropped.xlsx', 'dropped.docx']) older(recordOf(name), name.endsWith('xlsx') ? OLD : 'Hell');
  const work = again(3), state = await work.settled();
  expect(state.differ.n).toBe(5);
  expect(state.away.files).toEqual([{ id: expect.any(String), name: 'dropped.xlsx', record: { id: recordOf('dropped.xlsx'), collectionId: LIBRARY }, kind: 'sheet', dates: true }]);
  const both = work.run();
  await expect(work.run()).rejects.toMatchObject({ code: 'again_busy' });
  expect(await both).toMatchObject({ read: 3, more: 2 });
  expect(await work.run()).toMatchObject({ read: 2, more: 0 });
  expect(data(recordOf('day-4.xlsx')).text).toBe(NEW);
  expect(data(recordOf('dropped.xlsx')).text).toBe(OLD);
}, 60_000);

test('topics that Lumen found in a file are found again in its new text', async () => {
  const { data, recordOf, older, connect, again } = setup();
  const cell = (at: string, words: string) => `<c r="${at}" t="inlineStr"><is><t>${words}</t></is></c>`;
  await connect({ 'stock.xlsx': workbook('A1', 1, '', `<row r="1">${cell('A1', 'Item')}${cell('B1', 'Price')}</row><row r="2">${cell('A2', 'Oven')}<c r="B2"><v>1200</v></c></row>`) });
  const id = recordOf('stock.xlsx'), now = data(id), text = String(now.text).replace('Price', 'Weight');
  const before = fileTopics(text, 'stock.xlsx', new Set()).join(', ');
  // They are the names of its columns, not the words that stand out in all of it.
  expect([before === topics(text).join(', '), before.includes('Weight'), String(now.topics).includes('Price')]).toEqual([false, true, true]);
  older(id, text, { topics: before });
  const work = again();
  expect((await work.settled()).differ.n).toBe(1);
  expect(await work.run()).toMatchObject({ read: 1 });
  expect(data(id)).toMatchObject({ text: now.text, topics: now.topics });
}, 60_000);

test('an email that an older version read is read again too, from a folder and from a chat', async () => {
  const { app, call, data, recordOf, older, connect, add, olderChat, again } = setup();
  const mail = (words: string) => Buffer.from(['From: Lan <lan@quay.example>', 'Subject: Invoice', 'Content-Type: text/html', '', `<td style="font-size:0"><div style="font-size:13px">${words}</div></td>`].join('\r\n'));
  const [head, text] = ['From: Lan <lan@quay.example>\nSubject: Invoice', 'From: Lan <lan@quay.example>\nSubject: Invoice\n\nIt is due on Friday.'];
  await connect({ 'invoice.eml': mail('It is due on Friday.'), 'right.eml': mail('Another one.') });
  const chat = await add('second.eml', mail('It is due on Friday.'));
  // Read by this version, so nobody looks at them.
  expect(names(await again().settled())).toEqual([[], [], []]);
  const id = recordOf('invoice.eml');
  older(id, head);
  older(recordOf('right.eml'), String(data(recordOf('right.eml')).text));
  olderChat(chat, head);
  expect(await call('/api/chat-files', 'POST', { name: 'second.eml', data: mail('It is due on Friday.').toString('base64'), locale: 'en' })).toMatchObject({ older: true });
  const work = again();
  expect(names(await work.settled())).toEqual([['invoice.eml', 'second.eml'], [], []]);
  expect(work.state().differ.files.map(({ kind }) => kind)).toEqual(['mail', 'mail']);
  const done = await work.run();
  expect(done).toMatchObject({ read: 2, left: [] });
  expect([data(id).text, data(chat.original.record).text]).toEqual([text, text]);
  expect(work.undo(done.undo)).toEqual({ back: 2, lost: 0 });
  expect(app.store.getRecord(id).data.text).toBe(head);
}, 60_000);

test('an email that an older version read follows the rules of every file: closed while paused, found where it is now, topics as for a new one', async () => {
  const { app, folder, data, scan, recordOf, older, connect, again } = setup();
  const mail = (words: string) => Buffer.from(['From: Lan <lan@quay.example>', 'Subject: Harbour crane', '', words].join('\r\n'));
  await connect({ 'crane.eml': mail('The harbour crane lifts containers. The crane needs new cables before winter.') });
  const place = join(folder, 'crane.eml');
  utimesSync(place, new Date(1_790_000_000_123), new Date(1_790_000_000_123));
  await scan();
  const id = recordOf('crane.eml'), now = data(id);
  expect(now.topics).toBe(fileTopics(String(now.text), 'crane.eml', new Set()).join(', '));
  older(id, String(now.text));
  renameSync(place, join(folder, 'lifting.eml'));
  await scan();
  expect(recordOf('lifting.eml')).toBe(id);
  const old = 'From: Lan <lan@quay.example>\nSubject: Harbour crane';
  older(id, old, { topics: fileTopics(old, 'lifting.eml', new Set()).join(', ') });
  app.mind.configure({ running: false });
  const work = again();
  expect((await work.settled()).differ.n).toBe(0);
  await expect(work.run()).rejects.toMatchObject({ code: 'again_paused' });
  expect(data(id).text).toBe(old);
  app.mind.configure({ running: true });
  expect(names(await work.settled())).toEqual([['lifting.eml'], [], []]);
  expect(await work.run()).toMatchObject({ read: 1, left: [] });
  expect(data(id)).toMatchObject({ text: now.text, topics: fileTopics(String(now.text), 'lifting.eml', new Set()).join(', ') });
  expect(app.db.query('SELECT count(*) AS n FROM records WHERE collection_id = ? AND deleted = 0').get(LIBRARY)).toEqual({ n: 1 });
}, 60_000);

test('a file that was moved since it was read is still offered, also when it moved after Lumen looked', async () => {
  const { folder, scan, recordOf, older, connect, again, data } = setup();
  // Its time is not a whole second, which too many files share.
  await connect({ 'visit.xlsx': visit });
  const place = join(folder, 'visit.xlsx');
  utimesSync(place, new Date(1_790_000_000_123), new Date(1_790_000_000_123));
  await scan();
  const id = recordOf('visit.xlsx');
  const text = String(data(id).text);
  // Read by an older version that found the same text.
  older(id, text);
  renameSync(place, join(folder, 'doctor.xlsx'));
  await scan();
  expect(recordOf('doctor.xlsx')).toBe(id);
  older(id, OLD);
  const work = again();
  expect(names(await work.settled())).toEqual([['doctor.xlsx'], [], []]);
  // The same text as the file gives now, so that the look at the folder knows it again.
  older(id, text);
  renameSync(join(folder, 'doctor.xlsx'), join(folder, 'summer.xlsx'));
  await scan();
  expect(recordOf('summer.xlsx')).toBe(id);
  older(id, OLD);
  expect(await work.run()).toMatchObject({ read: 0 });
  expect(names(await work.settled())).toEqual([['summer.xlsx'], [], []]);
  expect(await work.run()).toMatchObject({ read: 1 });
  expect(data(id).text).toBe(text);
});
