import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openApp } from '../src/app';
import { filesRead } from '../src/mind/import-many';
import type { ImportOutcome } from '../src/mind/import-outcome';
import type { ImportFiles, ImportReport } from '../src/mind/import-report';
import { UNNEEDED_ROW, unneededAs } from '../src/mind/not-needed';
import { secretName } from '../src/mind/secret-files';
import type { Progress } from '../src/mind/sources';
import { dispatch } from '../src/server/router';
import { workDetails } from '../src/work/details';
import type { Work } from '../src/work/types';
import { answersWhenRead } from './answers-when-read';
import { memoryKeychain, temporaryHome } from './helpers';
import { zip } from './office-files';

setDefaultTimeout(60_000);

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let answers: () => void;
beforeEach(() => { answers = answersWhenRead(); data = temporaryHome(); files = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { answers(); app.close(); data.cleanup(); files.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const report = (id: string) => call<ImportReport>('GET', `/api/mind/sources/${id}/report`);
const listed = async (id: string, query: Record<string, string> = {}) => (await call<ImportFiles>('GET', `/api/mind/sources/${id}/found?${new URLSearchParams(query)}`)).files.map(({ path, state, reason }) => ({ path, state, reason }));
const scan = (progress: Progress = () => {}) => app.mind.sources.scan(new AbortController().signal, progress);
const anyway = (id: string, path: string) => call('POST', `/api/mind/sources/${id}/read-anyway`, { path });
const put = (root: string, content: Record<string, string>) => { for (const [path, text] of Object.entries(content)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); } };
async function connect(content: Record<string, string>) {
  const root = join(realpathSync(files.home), 'Harbour');
  mkdirSync(root);
  put(root, content);
  const { added } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [root] });
  return { root, id: added[0]! };
}
const library = () => JSON.stringify(app.store.listRecords('mind-library', { limit: 50 }).records);
/** One note, one film that is worth watching, and what programs left. */
const MIXED = { 'plan.md': 'The harbour opens in spring.', 'film.mov': 'x', 'talk/active.lock': '1', 'talk/voice.origin': 'x', 'draft.tmp': 'x', 'talk/Thumbs.db': 'x', 'later.txt': '' };

test('known names and empty files are one group, and anything unsure is not in it', () => {
  for (const path of ['a.lock', 'x/B.TMP', 'x/thumbs.db', 'Desktop.ini', 'voice.origin', 'big.crdownload']) expect(unneededAs({ path, size: 3 })).toBe('mind_technical');
  for (const path of ['lock', 'a.lock.md', 'thumbs.db.pdf', 'mythumbs.db', 'a.lock/plan.md', 'data.db', 'talk.ndjson', 'plan.bak', 'xlock']) expect(unneededAs({ path, size: 3 })).toBeNull();
  expect(unneededAs({ path: 'plan.md', size: 0 })).toBe('mind_empty');
});

test('they are in no count of what was left out or read, on no page', async () => {
  const { id } = await connect(MIXED);
  await scan();
  const seen = await report(id);
  expect(seen.files).toMatchObject({ done: 1, skipped: 1, failed: 0, waiting: 0, unneeded: 5 });
  expect(seen.reasons).toEqual([{ state: 'skipped', reason: 'data_media_needs_setup', n: 1 }]);
  expect(seen.folders).toEqual([{ name: '.', done: 1, skipped: 1, failed: 0, waiting: 0 }]);
  expect(seen.source.files).toMatchObject({ done: 1, skipped: 1, unneeded: 5 });
  const { kinds } = await call<ImportOutcome>('GET', `/api/mind/sources/${id}/outcome`);
  expect(kinds.reduce((sum, item) => sum + item.done + item.skipped + item.failed + item.waiting, 0)).toBe(2);
  // The line on Home, the list of what was not read, and the card behind the sign in the sidebar.
  expect(filesRead(app.store, app.mind.sources)).toEqual({ read: 1, unread: 1 });
  expect((await call<{ sources: { files: { path: string }[] }[] }>('GET', '/api/mind/unread')).sources.map((source) => source.files.map(({ path }) => path))).toEqual([['film.mov']]);
  expect(workDetails(app.store, app.mind.sources, null).problems).toMatchObject([{ reason: 'data_media_needs_setup', n: 1 }]);
  expect(app.store.db.query("SELECT sum(count) AS n FROM mind_events WHERE kind = 'skipped' AND source_id = ?").get(id)).toEqual({ n: 1 });

  expect((await listed(id)).map(({ path }) => path)).toEqual(['film.mov', 'plan.md']);
  expect(await listed(id, { state: 'unneeded' })).toEqual([
    { path: 'draft.tmp', state: 'unneeded', reason: 'mind_technical' }, { path: 'later.txt', state: 'unneeded', reason: 'mind_empty' },
    ...['Thumbs.db', 'active.lock', 'voice.origin'].map((name) => ({ path: `talk/${name}`, state: 'unneeded' as const, reason: 'mind_technical' })),
  ]);
  // Looking for its name finds it, so nothing is hidden for good.
  expect((await listed(id, { q: 'active' })).map(({ path }) => path)).toEqual(['talk/active.lock']);
});

test('nobody waits for them while files are read, neither on the page nor in the sign', async () => {
  const { id } = await connect(MIXED);
  const seen: [number | null, number, number | undefined][] = [];
  const steps: Promise<void>[] = [];
  await scan(() => { steps.push((async () => {
    const { files: now } = await report(id);
    const { jobs } = await call<Work>('GET', '/api/work');
    seen.push([now.waiting, now.done + now.skipped + now.failed + (now.waiting ?? 0), jobs.find((job) => job.kind === 'read')?.total]);
  })()); });
  await Promise.all(steps);
  expect(seen.length).toBeGreaterThan(0);
  for (const [, all, total] of seen) { expect(all).toBeLessThanOrEqual(2); expect(total ?? 2).toBe(2); }
});

test('sources from before change without a new import, and nothing stored is rewritten', async () => {
  const { id } = await connect(MIXED);
  await scan();
  app.close();
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  const rows = () => app.store.db.query('SELECT * FROM mind_files ORDER BY path').all();
  const before = rows();
  // No look since the start: the files that were found stand in the database alone.
  expect((await report(id)).files).toMatchObject({ done: 1, skipped: 1, unneeded: 5 });
  expect(app.store.db.query(`SELECT count(*) AS n FROM mind_files WHERE ${UNNEEDED_ROW}`).get()).toEqual({ n: 5 });
  expect(rows()).toEqual(before);
});

test('an empty file that gets words is read at the next look', async () => {
  const { root, id } = await connect(MIXED);
  await scan();
  put(root, { 'later.txt': 'The ferry leaves at noon.' });
  await scan();
  expect((await report(id)).files).toMatchObject({ done: 2, unneeded: 4 });
});

test('a technical file is read when the person asks for it, stays a record, and only that one is read', async () => {
  const { root, id } = await connect({ ...MIXED, 'parts.lock': 'Three parts of the crane are locked.', 'memory.tmp': 'a\0b' });
  await scan();
  await anyway(id, 'parts.lock');
  expect((await report(id)).files).toMatchObject({ done: 2, skipped: 1, unneeded: 6 });
  expect(await listed(id, { q: 'parts' })).toEqual([{ path: 'parts.lock', state: 'done', reason: null }]);
  put(root, { 'parts.lock': 'Four parts of the crane are locked by now.' });
  await scan();
  expect((await report(id)).files).toMatchObject({ done: 2, unneeded: 6 });
  expect(JSON.stringify(app.store.listRecords('mind-library', { limit: 10 }).records)).toContain('Four parts');
  // Without words it stays what it was, and the person is told.
  await expect(anyway(id, 'memory.tmp')).rejects.toMatchObject({ code: 'data_empty_text' });
  expect((await report(id)).files).toMatchObject({ done: 2, unneeded: 6 });
  // Only for this group: other files keep their own rules.
  for (const path of ['film.mov', 'plan.md', 'gone.lock']) await expect(anyway(id, path)).rejects.toMatchObject({ code: 'not_found' });
});

test('a file whose name may say that it holds keys keeps its own rules, and one picked by hand is never technical', async () => {
  const { id } = await connect({ 'plan.md': 'Plan.', 'passwords.tmp': 'x' });
  await scan();
  expect((await report(id)).files).toMatchObject({ done: 1, skipped: 1, unneeded: 0 });
  app.store.db.query("INSERT INTO mind_sources (id, kind, path, name, created_at) VALUES ('hand', 'upload', 'hand', 'Added files', 1)").run();
  app.store.db.query("INSERT INTO mind_files (source_id, path, size, mtime, state, reason, updated_at) VALUES ('hand', 'a/draft.tmp', 5, 1, 'skipped', 'data_file_format', 1)").run();
  expect(app.mind.sources.unneeded('hand').size).toBe(0);
  expect(filesRead(app.store, app.mind.sources).unread).toBe(2);
});

test('the names that programs put behind the name of a file with keys do not hide it, and nothing in it is kept by one press', async () => {
  const names = ['server.pem.tmp', 'server.key.lock', 'server.pem.swp', 'vault.kdbx.tmp', 'wallet.p12.crdownload', 'settings.py.tmp', 'dump.sql.temp', 'server.pem.4711.tmp', 'prod.env.lock.tmp'];
  for (const name of names) expect([name, secretName(name)]).toEqual([name, true]);
  for (const name of ['draft.tmp', 'yarn.lock', 'key.tmp', 'voice.origin', 'plan.md.tmp', 'answer.key.md']) expect([name, secretName(name)]).toEqual([name, false]);
  const { id } = await connect({ 'plan.md': 'Plan.', ...Object.fromEntries(names.map((name) => [name, 'Quillwort.'])) });
  await scan();
  expect((await report(id)).files).toMatchObject({ done: 1, skipped: names.length, unneeded: 0 });
  for (const path of names) await expect(anyway(id, path)).rejects.toMatchObject({ code: 'not_found' });
  // As an earlier version left it in a source that is paused.
  app.store.db.query("UPDATE mind_files SET reason = 'data_file_format' WHERE path = 'server.pem.tmp'").run();
  await expect(anyway(id, 'server.pem.tmp')).rejects.toMatchObject({ code: 'mind_secret' });
  expect(await listed(id, { q: 'server.pem.tmp' })).toEqual([{ path: 'server.pem.tmp', state: 'skipped', reason: 'mind_secret' }]);
  expect(library()).not.toContain('Quillwort');
  // Let in by the person like any other of them, it is read.
  await call('POST', `/api/mind/sources/${id}/allow`, { path: 'settings.py.tmp', allowed: true });
  expect(await listed(id, { q: 'settings' })).toEqual([{ path: 'settings.py.tmp', state: 'done', reason: null }]);
});

/** Invented, in the shapes that real ones have. */
const KEYS = {
  'a private key': '-----BEGIN OPENSSH PRIVATE KEY-----\nquillwort\n-----END OPENSSH PRIVATE KEY-----', 'a token': `token ghp_${'Quillwort7'.repeat(4)}`,
  'an access key': `AKIA${'QUILLWORT7QUILLW'}`, 'a password': "DB_PASSWORD='quillwort-7-harbour'", 'a password without quotes': 'DB_PASSWORD=quillwort-7-harbour',
  'a password in settings': `db:\n  password: quillwort${'-7-harbour'}`, 'a file for signing in': `machine harbour.example login a password quillwort${'-7-harbour'}`,
};
for (const [what, text] of Object.entries(KEYS)) test(`a technical file with ${what} is left out at every reading, and the page says so`, async () => {
  const { root, id } = await connect({ 'draft.tmp': 'The crane is painted in May.', 'other.tmp': `Notes.\n${text}\n` });
  await scan();
  await expect(anyway(id, 'other.tmp')).rejects.toMatchObject({ code: 'data_code_key' });
  await anyway(id, 'draft.tmp');
  expect(library()).toContain('painted in May');
  // Another program writes a file of its own under the name that was read once.
  put(root, { 'draft.tmp': `Written by another program.\n${text}\n` });
  await scan();
  expect(await listed(id)).toEqual(['draft.tmp', 'other.tmp'].map((path) => ({ path, state: 'skipped', reason: 'data_code_key' })));
  expect((await report(id)).files).toMatchObject({ done: 0, skipped: 2, unneeded: 0 });
  expect(library()).not.toMatch(/quillwort/i);
  // Without the key it is read again.
  put(root, { 'draft.tmp': 'The crane is painted in June.' });
  await scan();
  expect(library()).toContain('painted in June');
});

test('dropped alone or in a folder, a technical file is refused as before, whatever its name says', async () => {
  const kept = () => app.store.db.query('SELECT count(*) AS n FROM records').get();
  const before = kept();
  for (const name of ['server.pem.tmp', 'draft.tmp', 'server.pem']) for (const folder of [undefined, `Harbour/${name}`]) {
    await expect(app.mind.sources.file(name, Buffer.from(KEYS['a private key']), folder)).rejects.toMatchObject({ code: 'data_file_format' });
  }
  expect(kept()).toEqual(before);
  expect(filesRead(app.store, app.mind.sources).read).toBe(0);
});

test('a file that was read and holds nothing now is not hidden, and one that could not be read for a moment is read again', async () => {
  const { root, id } = await connect({ 'note.md': 'The mast is down.', 'parts.lock': 'Three parts.', 'later.txt': '' });
  await scan();
  await anyway(id, 'parts.lock');
  put(root, { 'note.md': '', 'parts.lock': 'a\0b' });
  await scan();
  expect((await report(id)).files).toMatchObject({ done: 0, skipped: 2, unneeded: 1 });
  expect(await listed(id)).toEqual([{ path: 'note.md', state: 'skipped', reason: 'data_empty_text' }, { path: 'parts.lock', state: 'skipped', reason: 'data_file_format' }]);
  expect(app.store.db.query("SELECT sum(count) AS n FROM mind_events WHERE kind = 'skipped' AND source_id = ?").get(id)).toEqual({ n: 2 });
  put(root, { 'parts.lock': 'Four parts by now.' });
  await scan();
  expect((await report(id)).files).toMatchObject({ done: 1, skipped: 1, unneeded: 1 });
  expect(library()).toContain('Four parts by now');
});

test('disconnected while one is read, it says that the source is gone', async () => {
  const { id } = await connect({ 'draft.tmp': 'The crane is painted in May.' });
  await scan();
  const { sources } = app.mind;
  const read = sources.readOne.bind(sources);
  sources.readOne = async (...given) => { app.store.db.query('DELETE FROM mind_files WHERE source_id = ?').run(id); app.store.db.query('DELETE FROM mind_sources WHERE id = ?').run(id); sources.readOne = read; throw new Error('FOREIGN KEY constraint failed', { cause: given }); };
  await expect(sources.readAnyway(id, 'draft.tmp', new AbortController().signal)).rejects.toMatchObject({ code: 'not_found' });
});

test('a zip has the same group', async () => {
  const path = join(realpathSync(files.home), 'Harbour.zip');
  writeFileSync(path, zip({ 'plan.md': 'Plan.', 'a.lock': '1', 'none.txt': '' }));
  const { added } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [path] });
  await scan();
  expect((await report(added[0]!)).files).toMatchObject({ done: 1, skipped: 0, unneeded: 2 });
});

test('an empty file with code belongs to the question about code, and is not needed once code is read', async () => {
  const { id } = await connect({ 'note.md': 'The crane was painted.', 'crane.py': 'print("crane")', '__init__.py': '' });
  await scan();
  expect(await report(id)).toMatchObject({ files: { done: 1, unneeded: 0 }, code: { waiting: 2 } });
  await call('POST', `/api/mind/sources/${id}/code`, { read: true });
  await scan();
  expect(await report(id)).toMatchObject({ files: { done: 2, skipped: 0, unneeded: 1 }, code: { waiting: 0 } });
});
