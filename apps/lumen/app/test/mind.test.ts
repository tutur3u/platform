import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AppOptions, openApp } from '../src/app';
import { classify, dueDate } from '../src/mind/capture';
import { recordAccess } from '../src/generate/record-access';
import { recall } from '../src/mind/recall';
import type { Captured, MindEvent, NextStep, Source } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
const open = (options: AppOptions = {}) => openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', ...options });

beforeEach(() => { data = temporaryHome(); files = temporaryHome(); app = open(); });
afterEach(() => { app.close(); data.cleanup(); files.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const file = (name: string, text: string) => { const path = join(files.home, name); mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text); return path; };
const library = () => app.store.listRecords('mind-library').records;
const connect = () => call<{ sources: Source[] }>('POST', '/api/mind/sources', { paths: [files.home] });

/** A stored (uncompressed) zip, enough to exercise the reader. */
function zip(entries: Record<string, string>) {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const body = Buffer.from(text);
    const title = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(body.length, 22); local.writeUInt16LE(title.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(title.length, 28); central.writeUInt32LE(offset, 42);
    parts.push(local, title, body); directory.push(central, title);
    offset += 30 + title.length + body.length;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(directory.length / 2, 8); end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(list.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, list, end]);
}

test('a connected folder is read, kept up to date and never followed outside itself', async () => {
  const plan = file('work/Harbour Bridge Plan.md', 'The harbour bridge opens in spring.');
  file('.env', 'TOKEN=abc'); file('node_modules/x.txt', 'no'); file('sound.mp3', 'x');
  symlinkSync('/etc', join(files.home, 'outside'));
  await connect();
  await app.mind.run(true);
  expect(library().map((record) => record.data.title)).toEqual(['Harbour Bridge Plan']);
  writeFileSync(plan, 'The harbour bridge opens in summer instead.');
  await app.mind.run(true);
  expect(library()[0]!.data.text).toContain('summer');
  // A user's own edit wins over the file.
  app.store.updateRecord(library()[0]!.id, { ...library()[0]!.data, text: 'Mine' });
  writeFileSync(plan, 'A third version of the file.');
  await app.mind.run(true);
  expect(library()[0]!.data.text).toBe('Mine');
  rmSync(plan);
  await app.mind.run(true);
  const { sources } = await call<{ sources: Source[] }>('GET', '/api/mind/sources');
  expect(sources[0]!.files).toEqual({ done: 0, skipped: 1, failed: 0, missing: 1, unneeded: 0 });
  expect(library()).toHaveLength(1);
});

test('a file has the day on which it was changed where the person is, and a stored day stays', async () => {
  const zone = process.env.TZ;
  try {
    for (const [name, at, day] of [
      ['Asia/Ho_Chi_Minh', '2026-12-23T05:30:00+07:00', '2026-12-23'], ['America/Los_Angeles', '2026-12-22T20:30:00-08:00', '2026-12-22'],
    ] as const) {
      process.env.TZ = name;
      const now = Date.parse(at);
      app.close(); data.cleanup(); data = temporaryHome(); app = open();
      const path = file('early.md', 'The ferry timetable.');
      utimesSync(path, now / 1000, now / 1000);
      await connect();
      await app.mind.run(true);
      expect(library().map((record) => [name, record.data.modified])).toEqual([[name, day]]);
      // A day that is already stored is not written again while its file stays the same.
      app.store.updateRecord(library()[0]!.id, { ...library()[0]!.data, modified: '2026-12-01' });
      await app.mind.run(true);
      expect(library()[0]!.data.modified).toBe('2026-12-01');
    }
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});

test('a file longer than a record holds is said to be cut, wherever it was added', async () => {
  const long = `${'Tide table. '.repeat(1_700)}The assembly code is KESTREL.`;
  const path = file('handbook.md', long);
  file('short.md', 'Tide table.');
  await connect();
  await app.mind.run(true);
  expect(app.mind.status().lastPass).toMatchObject({ read: 2, cut: 1 });
  const listed = async () => (await call<{ sources: Source[] }>('GET', '/api/mind/sources')).sources[0]!;
  const source = await listed();
  expect(source).toMatchObject({ cut: 1, files: { done: 2 } });
  const { files: cut } = await call<{ files: { path: string; reason: string }[] }>('GET', `/api/mind/sources/${source.id}/files?state=cut`);
  expect(cut).toMatchObject([{ path: 'handbook.md', reason: 'mind_long' }]);
  const events = async () => (await call<{ events: MindEvent[] }>('GET', '/api/mind/timeline?kind=cut')).events;
  expect(await events()).toMatchObject([{ kind: 'cut', count: 1, record: { title: 'handbook' } }]);
  // Nothing changed, so nothing is said again. A shorter version clears the notice.
  await app.mind.run(true);
  expect(app.mind.status().lastPass).toMatchObject({ read: 0, cut: 0 });
  expect(await events()).toHaveLength(1);
  writeFileSync(path, 'Short now.');
  await app.mind.run(true);
  expect((await listed()).cut).toBe(0);

  const drop = (name: string, text: string) => call<{ cut: boolean; record: { id: string } }>('POST', '/api/mind/files', { name, data: Buffer.from(text).toString('base64') });
  const dropped = await drop('dropped.txt', long);
  expect(dropped.cut).toBe(true);
  expect(String(app.store.getRecord(dropped.record.id).data.text)).not.toContain('KESTREL');
  expect((await drop('fits.txt', 'x'.repeat(20_000))).cut).toBe(false);
  expect(await events()).toHaveLength(2);
  const add = (value: string) => call<{ input: { cut: boolean } }>('POST', '/api/data/raw', { collectionId: 'default-notes', source: 'text', value, prepare: false });
  expect((await add(long)).input.cut).toBe(true);
  expect((await add('A short text.')).input.cut).toBe(false);
});

test('an unplugged folder marks nothing missing and a deleted record stays deleted', async () => {
  const path = file('One idea.txt', 'First text');
  await connect();
  await app.mind.run(true);
  app.store.deleteRecord(library()[0]!.id);
  writeFileSync(path, 'Second, longer text');
  await app.mind.run(true);
  expect(library()).toHaveLength(0);
  rmSync(files.home, { recursive: true });
  await app.mind.run(true);
  const { sources } = await call<{ sources: Source[] }>('GET', '/api/mind/sources');
  expect(sources[0]).toMatchObject({ error: 'mind_missing', files: { missing: 0 } });
});

test('wide folders and Lumen\'s own data cannot be connected', async () => {
  for (const path of ['/', data.home, join(data.home, '..')]) {
    expect(call('POST', '/api/mind/sources', { paths: [path] })).rejects.toThrow(/mind_folder/);
  }
});

test('zips are read by path or uploaded in parts, and removing one can remove its records', async () => {
  const bytes = zip({ 'notes/Lantern Festival.md': 'Lantern plans', '__MACOSX/x.txt': 'junk' });
  writeFileSync(join(files.home, 'a.zip'), bytes);
  await call('POST', '/api/mind/sources', { paths: [join(files.home, 'a.zip')] });
  const half = Math.floor(bytes.length / 2);
  const first = await call<{ id: string }>('POST', '/api/mind/sources/upload', { name: 'b.zip', offset: 0, data: bytes.subarray(0, half).toString('base64'), last: false });
  await call('POST', '/api/mind/sources/upload', { id: first.id, name: 'b.zip', offset: half, data: bytes.subarray(half).toString('base64'), last: true });
  await app.mind.run(true);
  expect(library()).toHaveLength(2);
  const { sources } = await call<{ sources: Source[] }>('GET', '/api/mind/sources');
  const { token } = await call<{ token: string }>('GET', `/api/mind/sources/${sources[0]!.id}/removal`);
  await call('DELETE', `/api/mind/sources/${sources[0]!.id}?records=true&seen=${token}`);
  expect(library()).toHaveLength(1);
  expect(call('POST', '/api/mind/sources/upload', { name: 'c.zip', offset: 0, data: Buffer.from('not a zip at all, really').toString('base64'), last: true })).rejects.toThrow('data_file_invalid');
  // A part that does not follow the one before is refused, and nothing of the upload stays.
  const started = await call<{ id: string }>('POST', '/api/mind/sources/upload', { name: 'd.zip', offset: 0, data: Buffer.from('one').toString('base64'), last: false });
  const next = { id: started.id, name: 'd.zip', data: Buffer.from('two').toString('base64'), last: false };
  await expect(call('POST', '/api/mind/sources/upload', { ...next, offset: 2 })).rejects.toThrow('data_size');
  await expect(call('POST', '/api/mind/sources/upload', { ...next, offset: 3 })).rejects.toThrow('data_size');
  await call('POST', '/api/mind/sources/upload', { ...next, offset: 0 });
  await call('POST', '/api/mind/sources/upload', { ...next, offset: 3 });
});

test('typed text goes where it belongs', async () => {
  expect(classify('What did we decide on pricing').kind).toBe('ask');
  expect(classify('Tóm tắt tuần này').kind).toBe('ask');
  expect(classify('Pricing stays at 20 until June.').kind).toBe('note');
  expect(classify('remind me to call Lan tomorrow')).toEqual({ kind: 'task', text: 'call Lan tomorrow' });
  expect(classify('remember that I prefer short answers').kind).toBe('memory');
  expect(classify('https://example.com/a').kind).toBe('link');
  expect(classify('Lan Tran lan@example.com').kind).toBe('contact');
  expect(dueDate('send it on friday', new Date(2026, 11, 22))).toBe('2026-12-25');
  expect(dueDate('gọi ngày mai', new Date(2026, 11, 31))).toBe('2027-01-01');
  expect(await call<Captured>('POST', '/api/mind/capture', { text: 'Why is that?' })).toEqual({ kind: 'ask' });
  const task = await call<Captured>('POST', '/api/mind/capture', { text: 'todo: send invoice 2030-01-05' });
  expect(app.store.getRecord(task.record!.id).data).toMatchObject({ due_date: '2030-01-05', done: false });
  const asNote = await call<Captured>('POST', '/api/mind/capture', { text: 'Why is that?', as: 'note' });
  expect(asNote).toMatchObject({ kind: 'note', record: { collectionId: 'default-notes' } });
});

test('the profile is a record, shapes next steps and joins chats only while recall is on', async () => {
  const start = await call<NextStep[]>('GET', '/api/mind/steps');
  expect(start.map((step) => step.kind)).toEqual(['profile', 'source']);
  await call('PUT', '/api/mind/profile/me', { name: 'Sam', goals: '- Launch the pottery studio', focus: 'pottery' });
  app.store.createRecords('default-tasks', [{ title: 'Order pottery wheel', due_date: '2020-01-01', status: 'todo' }, { title: 'Pay water bill', due_date: '2020-01-01', status: 'todo' }]);
  const steps = await call<NextStep[]>('GET', '/api/mind/steps');
  expect(steps[0]).toMatchObject({ kind: 'overdue', title: 'Order pottery wheel' });
  expect(steps.find((step) => step.kind === 'goal')?.title).toBe('Launch the pottery studio');
  await call('POST', '/api/mind/steps', { key: steps[0]!.key });
  expect((await call<NextStep[]>('GET', '/api/mind/steps'))[0]!.title).toBe('Pay water bill');
  expect(recall(app.store, { question: 'anything', everything: false })).toEqual({ text: '' });
  await call('PUT', '/api/mind/settings', { recall: true });
  expect(recall(app.store, { question: 'anything', everything: false }).text).toContain('Sam');
  await call('PUT', '/api/mind/settings', { recall: false });
  expect(recall(app.store, { question: 'anything', everything: false })).toEqual({ text: '' });
});

test('memories are found by an unrestricted chat only, once recall is on', async () => {
  const asked = (question: string, everything = true) => ({ question, everything, threadId: 'thread', access: recordAccess(app.store, { scope: { kind: 'all' }, links: 'all' }) });
  await call('POST', '/api/mind/capture', { text: 'remember that the pottery kiln needs repair' });
  expect(recall(app.store, asked('pottery kiln status')).text).toBe('');
  await call('PUT', '/api/mind/settings', { recall: true });
  expect(recall(app.store, asked('pottery kiln status')).text).toContain('needs repair');
  expect(recall(app.store, asked('pottery kiln status', false)).text).toBe('');
  expect(recall(app.store, asked('weather')).text).toBe('');
  const chat = (id: string, scope: object, answer: string) => {
    app.db.query('INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(id, 'Kiln', JSON.stringify(scope));
    app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, 'pottery kiln status', ?, '[]', 'p', 'm', 1)").run(id, id, answer);
  };
  chat('open', { kind: 'all' }, 'It was fixed in May');
  chat('narrow', { kind: 'records', ids: ['x'] }, 'A private detail');
  const { text } = recall(app.store, asked('pottery kiln status'));
  expect(text).toContain('fixed in May');
  expect(text).not.toContain('private detail');
});

test('the overview describes the workspace and the day is remembered', async () => {
  app.store.createRecords('default-notes', ['Solar panels in Hue', 'Solar panels in Da Nang', 'Bakery menu'].map((title) => ({ title, body: `${title} details and more words to read here.` })));
  await app.mind.run(true);
  const view = await call<import('../src/mind/types').Overview>('GET', '/api/mind/overview');
  expect(view.totals.records).toBe(3);
  expect(view.themes[0]).toMatchObject({ label: 'Solar panels', count: 2 });
  expect(app.db.query('SELECT records FROM mind_days').all()).toEqual([{ records: 3 }]);
});

test('every number on Home counts exactly the records its list shows, and the steps share the answers of the records', async () => {
  const { localDay } = await import('../src/guidance/facts');
  const day = (n: number) => localDay(Date.now() + n * 86_400_000);
  const [late, soon] = app.store.createRecords('default-tasks', [
    { title: 'Order chairs', due_date: day(-3) }, { title: 'Call Kofi', due_date: day(14) }, { title: 'Later', due_date: day(15) },
    { title: 'Finished', due_date: day(-3), done: true, status: 'done' }, { title: 'No date' }]);
  app.store.createRecords('default-notes', [{ title: 'Old note' }]);
  app.db.run("UPDATE records SET updated_at = ? WHERE collection_id = 'default-notes'", [Date.now() - 8 * 86_400_000]);
  app.store.createRecords('default-contacts', [{ name: 'Lena', birthday: `1990-${day(3).slice(5)}` }]);
  const overview = () => call<import('../src/mind/types').Overview>('GET', '/api/mind/overview');
  const view = await overview();
  expect(view.numbers).toMatchObject({ records: 7, changed: 6, overdue: 1, soon: 1, alone: 7 });
  const { records } = await call<{ records: { id: string; due?: string }[] }>('GET', '/api/explorer/records');
  expect(records.filter((record) => record.due && record.due < view.numbers.today).map(({ id }) => id)).toEqual([late!.id]);
  const kinds = async () => (await overview()).steps.map(({ kind }) => kind);
  expect(await kinds()).toEqual(expect.arrayContaining(['overdue', 'soon', 'birthday']));
  // Put aside on the record, and gone from Home.
  const step = view.steps.find(({ kind }) => kind === 'soon')!;
  expect(step.record!.id).toBe(soon!.id);
  await call('POST', `/api/records/${soon!.id}/guidance/dismiss`, { keys: [step.fact!.key] });
  expect(await kinds()).not.toContain('soon');
  // Finished on Home, and gone from the number.
  await call('POST', `/api/records/${late!.id}/guidance/apply`, { do: 'set', record: late!.id, field: 'done', value: true });
  expect((await overview()).numbers.overdue).toBe(0);
});
