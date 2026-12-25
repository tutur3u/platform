import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { ChatStore } from '../src/chat/store';
import { type ChatTurn, observedChat } from '../src/chat/types';
import type { RecordTimeline } from '../src/data/record-timeline-types';
import type { ImportFiles, ImportReport } from '../src/mind/import-report';
import { readShare } from '../src/mind/read-share';
import type { Source } from '../src/mind/types';
import { ModelCatalog } from '../src/model-catalog/service';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { fakeStudio, MODEL } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let fake: ReturnType<typeof fakeStudio>;
let folder: string;
const LONG = `Harbour handbook.\n${'Tide table. '.repeat(3_000)}The code is KESTREL.`;
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })) as Promise<T>;

beforeEach(() => {
  data = temporaryHome();
  fake = fakeStudio({ loaded: 32_768 });
  app = openApp(join(data.home, 'lumen'), { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: fake.fetcher, fetch: async () => new Response('no', { status: 500 }) });
  folder = join(data.home, 'papers');
  mkdirSync(folder);
});
afterEach(() => { app.close(); data.cleanup(); });

async function connected(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  await call('POST', '/api/mind/sources', { paths: [folder] });
  await app.mind.run(true);
  const { sources } = await call<{ sources: Source[] }>('GET', '/api/mind/sources');
  const row = (name: string) => app.db.query('SELECT record_id AS record, reason, state, text_hash AS hash FROM mind_files WHERE path = ?').get(name) as { record: string; reason: string | null; state: string; hash: string };
  return { source: sources[0]!.id, row };
}

test('how much of a long file was read is said on its record and in the import, and a short one says nothing', async () => {
  const { source, row } = await connected({ 'handbook.md': LONG, 'short.md': 'Tide table.' });
  const share = { read: 20_000, total: LONG.length };
  expect(readShare(app.store, row('handbook.md').record)).toEqual(share);
  expect(readShare(app.store, row('short.md').record)).toBeNull();
  expect((await call<RecordTimeline>('GET', `/api/records/${row('handbook.md').record}/timeline`)).share).toEqual(share);
  expect((await call<RecordTimeline>('GET', `/api/records/${row('short.md').record}/timeline`)).share).toBeUndefined();
  const { files } = await call<ImportFiles>('GET', `/api/mind/sources/${source}/found?state=cut`);
  expect(files).toMatchObject([{ path: 'handbook.md', cut: true, share }]);
  expect((await call<ImportReport>('GET', `/api/mind/sources/${source}/report`)).files).toMatchObject({ done: 2, cut: 1 });
  // Deleting the record for good leaves no trace of how long its file was.
  const { record } = row('handbook.md');
  const { token } = await call<{ token: string }>('GET', `/api/records/${record}/erase`);
  await call('POST', `/api/records/${record}/erase`, { token, confirm: true });
  expect(row('handbook.md')).toMatchObject({ reason: 'mind_deleted' });
});

test('a long file from an earlier version is counted at the next look, and nothing else about it changes', async () => {
  const { row } = await connected({ 'edited.md': LONG, 'away.md': `${LONG} Second`, 'same.md': `${LONG} Third` });
  const [edited, away, same] = ['edited.md', 'away.md', 'same.md'].map((name) => row(name)) as [ReturnType<typeof row>, ReturnType<typeof row>, ReturnType<typeof row>];
  app.store.updateRecord(edited.record, { ...app.store.getRecord(edited.record).data, topics: 'mine', text: `Mine. ${LONG.slice(0, 500)}` });
  const before = [edited, away, same].map(({ record }) => app.store.getRecord(record));
  app.db.run("UPDATE mind_files SET reason = 'mind_long'");
  expect(readShare(app.store, same.record)).toEqual({ read: 20_000, total: null });
  // One of them cannot be read any more, although it looks the same from outside.
  const path = join(folder, 'away.md');
  const { mtimeMs } = await Bun.file(path).stat();
  writeFileSync(path, ' '.repeat(Buffer.byteLength(`${LONG} Second`)));
  utimesSync(path, mtimeMs / 1_000, mtimeMs / 1_000);
  app.db.query('UPDATE mind_files SET mtime = ? WHERE path = ?').run(Math.trunc((await Bun.file(path).stat()).mtimeMs), 'away.md');
  await app.mind.run(true);
  expect(readShare(app.store, same.record)).toEqual({ read: 20_000, total: LONG.length + 6 });
  expect(readShare(app.store, edited.record)).toEqual({ read: 20_000, total: LONG.length });
  expect(row('same.md')).toMatchObject({ state: 'done', hash: same.hash });
  expect(row('edited.md')).toMatchObject({ state: 'done', hash: edited.hash });
  expect(row('away.md')).toMatchObject({ state: 'done', reason: 'mind_long:0', hash: away.hash });
  expect([edited, away, same].map(({ record }) => app.store.getRecord(record))).toEqual(before);
  // Counted once, also the one that could not be.
  await app.mind.run(true);
  expect(app.mind.status().lastPass).toMatchObject({ read: 0, cut: 0 });
});

test('the model and the answer say that only the beginning of a file was read', async () => {
  const { row } = await connected({ 'handbook.md': LONG });
  const { record } = row('handbook.md');
  const chats = new ChatStore(app.store, new UsageStore(app.db, new ModelCatalog(data.home)));
  const { id } = chats.create({ scope: { kind: 'records', ids: [record] } });
  const response = await call<Response>('POST', `/api/chat/${id}/send`, { question: 'What does the harbour handbook say?', provider: 'lmstudio', model: MODEL, observed: observedChat(chats.detail(id)) });
  expect((await response.text()).trim().split('\n').map((line) => JSON.parse(line).type).at(-1)).toBe('done');
  expect(JSON.stringify(fake.state.chats.at(-1)!.messages)).toContain(`the first 20000 of ${LONG.length} characters`);
  const [turn] = chats.turns(id) as [ChatTurn];
  if (turn.sources.length) expect(turn.cut).toMatchObject([{ id: record, share: { read: 20_000, total: LONG.length } }]);
  app.db.query('UPDATE chat_turns SET sources = ?').run(JSON.stringify([{ id: record, title: 'handbook', collectionId: 'mind-library', linked: false }]));
  expect(chats.turns(id)[0]!.cut).toMatchObject([{ id: record, share: { read: 20_000, total: LONG.length } }]);
});

test('a file with its original counts as well, and a text that fills the room has no known length', async () => {
  const add = async (text: string, name: string) => (await call<{ original: { record: string } }>('POST', '/api/chat-files', { name, data: Buffer.from(text).toString('base64') })).original.record;
  expect(readShare(app.store, await add(LONG, 'minutes.txt'))).toEqual({ read: 20_000, total: LONG.length });
  expect(readShare(app.store, await add('Short', 'short.txt'))).toBeNull();
  expect(readShare(app.store, await add('Tide table. '.repeat(40_000), 'book.txt'))).toEqual({ read: 20_000, total: null });
  // The last sign that is read is a line break, which is not kept.
  expect(readShare(app.store, await add('Tide table 1234567.\n'.repeat(40_000), 'lines.txt'))).toEqual({ read: 20_000, total: null });
});
