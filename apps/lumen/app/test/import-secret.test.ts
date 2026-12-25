import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { chmodSync, mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openApp } from '../src/app';
import type { ImportFiles, ImportReport } from '../src/mind/import-report';
import { Allowed, secretName } from '../src/mind/secret-files';
import type { Progress } from '../src/mind/sources';
import { dispatch } from '../src/server/router';
import { answersWhenRead } from './answers-when-read';
import { fakeStudio, MODEL } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';
import { zip } from './office-files';

setDefaultTimeout(60_000);

let data: ReturnType<typeof temporaryHome>;
let files: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let answers: () => void;
const open = () => openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
beforeEach(() => { answers = answersWhenRead(); data = temporaryHome(); files = temporaryHome(); app = open(); });
afterEach(() => { answers(); app.close(); data.cleanup(); files.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const report = (id: string) => call<ImportReport>('GET', `/api/mind/sources/${id}/report`);
const found = (id: string, query: Record<string, string> = {}) => call<ImportFiles>('GET', `/api/mind/sources/${id}/found?${new URLSearchParams(query)}`);
const allow = (id: string, path: string, allowed = true) => call('POST', `/api/mind/sources/${id}/allow`, { path, allowed });
const scan = (progress: Progress = () => {}) => app.mind.sources.scan(new AbortController().signal, progress);
const texts = () => app.store.listCollections().some((item) => item.id === 'mind-library') ? app.store.listRecords('mind-library', { limit: 1_000 }).records.map((record) => String(record.data.text)).sort() : [];
const events = (id: string) => app.store.db.query('SELECT kind, count FROM mind_events WHERE source_id = ? ORDER BY id').all(id) as { kind: string; count: number }[];
const settings = () => app.store.db.query("SELECT key, value FROM meta WHERE key LIKE 'setting.mind.allowed.%'").all() as { key: string; value: string }[];

const put = (root: string, content: Record<string, string>) => { for (const [path, text] of Object.entries(content)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); } };
async function connect(content: Record<string, string>, name = 'Harbour') {
  const root = join(realpathSync(files.home), name);
  mkdirSync(root);
  put(root, content);
  const { added } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [root] });
  return { root, id: added[0]! };
}
/** As an older build left it: read, although its name says what it may hold. */
async function readBefore() {
  const { root, id } = await connect({ 'plan.md': 'Plan.', 'list.txt': 'Invented words.' });
  await scan();
  renameSync(join(root, 'list.txt'), join(root, 'Passwords 2024.txt'));
  app.store.db.query("UPDATE mind_files SET path = 'Passwords 2024.txt' WHERE path = 'list.txt'").run();
  return { root, id };
}

test('names and types that may hold secrets are told from everyday ones', () => {
  for (const name of [
    'prod.env', 'server.pem', 'apple.p8', 'putty.ppk', 'login.keychain-db', 'Vault.kdbx', 'id_rsa', 'id_ed25519.pub', 'Passwords 2024.txt', 'password1.txt', 'My passwords.docx',
    'Chrome Passwords.csv', 'bitwarden_export_2024.json', '1Password Export.csv', 'api-key.txt', 'API keys.md', 'token.txt', 'token 2.txt', 'recovery codes.txt', 'secrets.json', 'client_secret_12.json',
    'credentials.csv', 'aws-credentials.txt', 'service-account.json', 'mật khẩu.txt', 'mật khẩu.txt'.normalize('NFD'), 'mat khau wifi.txt', 'Mã khôi phục.md', 'work/deep/secret.txt',
    'awsCredentials.ts', 'AWSCredentials.md', 'dbPassword.py', 'userPasswords.rb', 'serviceAccountKey.ts', 'clientSecret.docx', 'authTokens.ts', 'AppSecrets.cs', 'matKhau.txt', 'wp-config.php', 'settings.py', 'dump.sql',
  ]) expect([name, secretName(name)]).toEqual([name, true]);
  for (const name of [
    'plan.md', 'The secret garden.txt', 'Design tokens.md', 'Token economics.md', 'environment.md', 'env', 'keynote notes.md', 'Key results.md', 'Passport.pdf', 'monkey.txt', 'Recovery plan.md', 'secrets/plan.md', 'khẩu hiệu.txt', '1Password review.md',
    'TokenStore.ts', 'KeyboardView.ts', 'dumpling.sql', 'settings.md', 'JavaScript.md', 'PassportScan.pdf',
  ]) expect([name, secretName(name)]).toEqual([name, false]);
});

test('everything the earlier rule held back is still held back', () => {
  const words = ['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'credential', 'credentials', 'secret', 'secrets', 'password', 'passwords', 'service-account'];
  const around = ['%', '%.txt', 'my_%.txt', 'my-%.txt', 'my.%.txt', '%_old.txt', '%-2.txt', '%.prod.json', 'The %.txt'];
  // With a space in front the earlier rule did not hold a name back, and for "secret" that stays so.
  const names = words.flatMap((word) => around.filter((shape) => shape !== 'The %.txt' || !word.startsWith('secret')).map((shape) => shape.replaceAll('%', word)));
  for (const name of [...names, ...['pem', 'key', 'p12', 'pfx', 'kdbx', 'keychain', 'env'].map((type) => `any name.${type}`)].flatMap((name) => [name, name.toUpperCase()])) expect([name, secretName(name)]).toEqual([name, true]);
});

const user = test.skipIf(process.platform === 'win32' || process.getuid?.() === 0);
user('such a file is listed with the reason and never opened, also not to see whether it could be', async () => {
  const { root, id } = await connect({ 'plan.md': 'Plan.', 'Passwords 2024.txt': 'Invented words.' });
  const sources = app.mind.sources as unknown as { read: (...all: unknown[]) => Promise<unknown> };
  const read = sources.read.bind(sources), opened: string[] = [];
  sources.read = (...all) => { opened.push((all[2] as { path: string }).path); return read(...all); };
  await scan();
  chmodSync(join(root, 'Passwords 2024.txt'), 0);
  await scan();
  expect(opened).toEqual(['plan.md']);
  expect(await report(id)).toMatchObject({ look: { files: 2 }, files: { done: 1, skipped: 1, failed: 0 }, reasons: [{ state: 'skipped', reason: 'mind_secret', n: 1 }], closed: 0 });
  expect((await found(id, { reason: 'mind_secret' })).files).toMatchObject([{ path: 'Passwords 2024.txt', secret: 'closed', record: null }]);
  expect(texts()).toEqual(['Plan.']);
  expect(events(id)).toEqual([{ kind: 'source', count: expect.any(Number) }, { kind: 'added', count: 1 }, { kind: 'skipped', count: 1 }]);
  // Trying everything again does not open it either.
  await call('POST', `/api/mind/sources/${id}/retry`, {});
  await scan();
  expect(opened).toEqual(['plan.md']);
});

test('a file read before keeps its record, is not called gone, and is not read again', async () => {
  const { root, id } = await readBefore();
  const before = app.store.listRecords('mind-library', { limit: 10 }).records;
  writeFileSync(join(root, 'Passwords 2024.txt'), 'Invented words, and more of them now.');
  await scan();
  expect(app.store.listRecords('mind-library', { limit: 10 }).records).toEqual(before);
  expect(await report(id)).toMatchObject({ look: { files: 2 }, files: { done: 2, skipped: 0, missing: 0 }, closed: 1, reasons: [] });
  expect((await found(id, { reason: 'mind_secret', state: 'done' })).files).toMatchObject([{ path: 'Passwords 2024.txt', secret: 'closed', record: { title: 'list' } }]);
  expect(events(id).map((event) => event.kind)).toEqual(['source', 'added']);
  // Away and back again, it still is not opened, and it is what it was.
  renameSync(join(root, 'Passwords 2024.txt'), join(root, '..', 'away.txt'));
  await scan();
  expect((await report(id)).files).toMatchObject({ done: 1, missing: 1 });
  renameSync(join(root, '..', 'away.txt'), join(root, 'Passwords 2024.txt'));
  await scan();
  expect(await report(id)).toMatchObject({ files: { done: 2, missing: 0 }, closed: 1 });
  expect(app.store.listRecords('mind-library', { limit: 10 }).records).toEqual(before);
  // A record that the person deletes stays deleted.
  app.store.deleteRecord(before.find((record) => record.data.title === 'list')!.id);
  await scan();
  expect(texts()).toEqual(['Plan.']);
});

test('the person lets Lumen read one of them, and takes it back', async () => {
  const { root, id } = await connect({ 'plan.md': 'Plan.', 'Passwords 2024.txt': 'Invented words.', 'token.txt': 'Other words.' });
  const other = await connect({ 'Passwords 2024.txt': 'In another folder.' }, 'Other');
  await scan();
  await allow(id, 'Passwords 2024.txt');
  // The name is not kept in the setting, and a restart does not forget it.
  expect(settings()).toHaveLength(1);
  expect(settings()[0]!.value).not.toContain('assword');
  app.close(); app = open();
  await scan();
  expect(texts()).toEqual(['Invented words.', 'Plan.']);
  expect((await found(id)).files.map((file) => [file.path, file.state, file.secret])).toEqual([['Passwords 2024.txt', 'done', 'allowed'], ['plan.md', 'done', undefined], ['token.txt', 'skipped', 'closed']]);
  expect((await report(other.id)).files).toMatchObject({ done: 0, skipped: 1 });
  writeFileSync(join(root, 'Passwords 2024.txt'), 'Invented words, newer ones.');
  await scan();
  expect(texts()).toEqual(['Invented words, newer ones.', 'Plan.']);

  await allow(id, 'Passwords 2024.txt', false);
  // That it was let in once is kept, and its name still is not.
  expect(settings().map(({ value }) => value)).toEqual([expect.stringMatching(/^\["-([0-9a-f]{32})","\1@[0-9a-f]{32}"\]$/)]);
  writeFileSync(join(root, 'Passwords 2024.txt'), 'Invented words that Lumen does not see.');
  await scan();
  expect(texts()).toEqual(['Invented words, newer ones.', 'Plan.']);
  expect(await report(id)).toMatchObject({ closed: 1, files: { done: 2, skipped: 1 } });
  // Let in again, the version of today is read.
  await allow(id, 'Passwords 2024.txt');
  await scan();
  expect(texts()).toEqual(['Invented words that Lumen does not see.', 'Plan.']);
  await call('DELETE', `/api/mind/sources/${id}`);
  expect(settings()).toEqual([]);
});

test('taken back while other files are read, it is not opened any more', async () => {
  const { id } = await connect({ 'a.md': 'A.', 'token.txt': 'Invented words.' });
  await scan();
  // Let in, but not read yet, as after a failure.
  new Allowed(app.store, id).allow('token.txt', await app.mind.sources.letIn.markAt(id, 'token.txt'));
  writeFileSync(join(realpathSync(files.home), 'Harbour', 'a.md'), 'A, changed.');
  const pending: Promise<unknown>[] = [];
  await scan((_, done) => { if (done === 0) pending.push(allow(id, 'token.txt', false)); });
  await Promise.all(pending);
  expect(texts()).toEqual(['A, changed.']);
  expect(await report(id)).toMatchObject({ files: { done: 1, skipped: 1, failed: 0, waiting: 0 }, reasons: [{ reason: 'mind_secret' }] });
});

test('letting one in reads that file and no other, and a paused source stays paused', async () => {
  const { root, id } = await connect({ 'plan.md': 'Plan.', 'a/token.txt': 'Let in.', 'b/token.txt': 'Closed.', 'gone.md': 'Gone soon.' });
  await scan();
  await call('PATCH', `/api/mind/sources/${id}`, { paused: true });
  put(root, { ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`private${i}.md`, `Written after the pause ${i}.`])), 'plan.md': 'Plan, changed.', 'passwords.txt': 'Closed too.' });
  renameSync(join(root, 'gone.md'), join(root, '..', 'gone.md'));
  const other = await connect({ 'else.md': 'In another folder.' }, 'Other');
  const sources = app.mind.sources as unknown as { read: (...all: unknown[]) => Promise<unknown> };
  const read = sources.read.bind(sources), opened: string[] = [];
  sources.read = (...all) => { opened.push((all[2] as { path: string }).path); return read(...all); };
  const { look } = await report(id), before = events(id).length;

  await allow(id, 'a/token.txt');
  expect(opened).toEqual(['a/token.txt']);
  expect(texts()).toEqual(['Gone soon.', 'Let in.', 'Plan.']);
  expect(await report(id)).toMatchObject({ source: { paused: true }, look, files: { done: 3, skipped: 1, missing: 0 } });
  expect(events(id).slice(before)).toEqual([{ kind: 'added', count: 1 }]);
  expect((await report(other.id)).files).toMatchObject({ done: 0 });
  // Also when everything is paused. Asked twice at once, it is read once.
  await call('PUT', '/api/mind/settings', { running: false });
  await Promise.all([allow(id, 'b/token.txt'), allow(id, 'b/token.txt')]);
  expect(opened).toEqual(['a/token.txt', 'b/token.txt']);
  expect(texts()).toEqual(['Closed.', 'Gone soon.', 'Let in.', 'Plan.']);
  // Taken back and gone meanwhile, nothing is opened either.
  await allow(id, 'b/token.txt', false);
  renameSync(join(root, 'b/token.txt'), join(root, '..', 'away.txt'));
  await expect(allow(id, 'b/token.txt')).rejects.toThrow('mind_missing');
  await scan();
  expect(opened.slice(2)).toEqual(['else.md']);
  expect((await report(id)).source.paused).toBe(true);
});

test('while one that was let in is still read it is not called failed, and its source stays paused', async () => {
  const { root, id } = await connect({ 'plan.md': 'Plan.', 'token.txt': 'Let in.' });
  await scan();
  await call('PATCH', `/api/mind/sources/${id}`, { paused: true });
  put(root, { 'private.md': 'Written after the pause.' });
  type Marked = (...all: [...unknown[], () => Promise<unknown>]) => Promise<unknown>;
  const sources = app.mind.sources as unknown as { marked: Marked };
  const marked = sources.marked.bind(sources);
  // Its row is written, and the file takes long.
  const slowly = async (check: () => Promise<void>) => {
    let go = () => {};
    const until = new Promise<void>((resolve) => { go = resolve; });
    // What reads the file comes last, whatever stands before it.
    sources.marked = (...all) => marked(...all.slice(0, -1), async () => { await until; return (all.at(-1) as () => Promise<unknown>)(); });
    const answer = allow(id, 'token.txt');
    while (!app.mind.sources.open) await Bun.sleep(1);
    try { await check(); } finally { go(); await answer; sources.marked = marked; }
  };
  const unread = async () => (await call<{ sources: { files: { path: string }[] }[] }>('GET', '/api/mind/unread')).sources.flatMap((source) => source.files.map((file) => file.path));
  const count = async () => (await call<{ unread: number }>('GET', '/api/mind/reading')).unread;
  const token = async () => (await found(id, { q: 'token' })).files[0];
  /** What the list of running work and the card about the import say was not read. */
  const said = async () => [(await call<{ problems: { reason: string }[] }>('GET', '/api/work/details')).problems,
    (await call<{ result: { notRead: { reason: string }[] } | null }>('GET', '/api/mind/import')).result?.notRead ?? []].map((list) => list.map(({ reason }) => reason));
  /** Read, left out and failed: on its page, in the list of sources, and in the numbers of the list of files. */
  const counts = async () => [(await report(id)).files, app.mind.sources.list()[0]!.files,
    Object.fromEntries(await Promise.all((['done', 'skipped', 'failed'] as const).map(async (state) => [state, (await found(id, { state })).total])))].map(({ done, skipped, failed }) => [done, skipped, failed]);
  expect(await counts()).toEqual([[1, 1, 0], [1, 1, 0], [1, 1, 0]]);
  const work = async () => (await call<{ files: { read: number; unread: number } }>('GET', '/api/work')).files;
  expect(await work()).toEqual({ read: 1, unread: 1 });
  expect([await unread(), await count()]).toEqual([['token.txt'], 1]);
  expect(await said()).toEqual([['mind_secret'], ['mind_secret']]);
  await slowly(async () => {
    expect(await token()).toMatchObject({ state: 'skipped', reason: 'mind_secret', secret: 'allowed', reading: true, record: null });
    expect(await report(id)).toMatchObject({ source: { paused: true }, files: { done: 1, skipped: 0, failed: 0, waiting: 0 }, reasons: [] });
    expect(await counts()).toEqual([[1, 0, 0], [1, 0, 0], [1, 0, 0]]);
    expect([await unread(), await count()]).toEqual([[], 0]);
    expect(await said()).toEqual([[], []]);
    expect(await work()).toEqual({ read: 1, unread: 0 });
  });
  expect(await token()).toMatchObject({ state: 'done', secret: 'allowed', record: { title: 'token' } });
  expect((await token())!.reading).toBeUndefined();
  // Read again, it keeps its record meanwhile.
  put(root, { 'token.txt': 'Let in, and longer now.' });
  await slowly(async () => {
    expect(await token()).toMatchObject({ state: 'done', reading: true, record: { title: 'token' } });
    expect(await counts()).toEqual([[1, 0, 0], [1, 0, 0], [1, 0, 0]]);
  });
  expect(await counts()).toEqual([[2, 0, 0], [2, 0, 0], [2, 0, 0]]);
  expect(texts()).toEqual(['Let in, and longer now.', 'Plan.']);
  expect((await report(id)).source.paused).toBe(true);
});

test('letting one in while Lumen reads waits for that, and does not start another look', async () => {
  const { root, id } = await connect({ 'a.md': 'A.', 'token.txt': 'Let in.', 'secrets.json': '{"a":"Let in and taken back."}' });
  await app.mind.run(true);
  put(root, { 'a.md': 'A, changed.' });
  const running = app.mind.run(true);
  const answers = [allow(id, 'token.txt'), allow(id, 'secrets.json'), allow(id, 'secrets.json', false)];
  await running;
  put(root, { 'late.md': 'Written later.' });
  await Promise.all(answers);
  expect(texts()).toEqual(['A, changed.', 'Let in.']);
  expect((await report(id)).files).toMatchObject({ done: 2, waiting: 0 });
});

test('once the record of such a file is deleted, the list says whether its text is still in the history', async () => {
  const { id } = await readBefore();
  const row = async (path: string) => { const { secret, left, record } = (await found(id)).files.find((file) => file.path === path)!; return { secret, left, record: record?.title }; };
  await scan();
  expect(await row('Passwords 2024.txt')).toEqual({ secret: 'closed', left: undefined, record: 'list' });
  const record = app.store.listRecords('mind-library', { limit: 10 }).records.find((item) => item.data.title === 'list')!;
  app.store.deleteRecord(record.id);
  for (const look of [() => {}, scan]) { await look(); expect(await row('Passwords 2024.txt')).toEqual({ secret: 'closed', left: 'history', record: undefined }); }
  const { token } = await call<{ token: string }>('GET', `/api/records/${record.id}/erase`);
  await call('POST', `/api/records/${record.id}/erase`, { token, confirm: true });
  for (const look of [() => {}, scan]) { await look(); expect(await row('Passwords 2024.txt')).toEqual({ secret: 'closed', left: 'erased', record: undefined }); }
});

test('one that was opened without giving a record is not called unopened, and one that never was is', async () => {
  const { id } = await connect({ 'plan.md': 'Plan.', 'token.txt': '', 'secrets.json': '{}' });
  await scan();
  await allow(id, 'token.txt');
  await allow(id, 'token.txt', false);
  await scan();
  expect((await found(id)).files.map(({ path, secret, left }) => [path, secret, left])).toEqual([['plan.md', undefined, undefined], ['secrets.json', 'closed', undefined], ['token.txt', 'closed', 'taken']]);
});

test('only a listed file with such a name can be let in', async () => {
  const { id } = await connect({ 'plan.md': 'Plan.', 'token.txt': 'Invented words.' });
  await scan();
  for (const path of ['plan.md', 'passwords.txt', '../token.txt']) await expect(allow(id, path)).rejects.toThrow('not_found');
  await expect(allow('nothing', 'token.txt')).rejects.toThrow('not_found');
  await expect(call('POST', `/api/mind/sources/${id}/allow`, { path: 'token.txt' })).rejects.toThrow('invalid_request');
  expect(settings()).toEqual([]);
});

test('in a zip it is the same', async () => {
  const path = join(realpathSync(files.home), 'notes.zip');
  writeFileSync(path, zip({ 'plan.md': 'Plan.', 'work/mật khẩu.txt': 'Invented words.' }));
  const { added } = await call<{ added: string[] }>('POST', '/api/mind/sources', { paths: [path] });
  const id = added[0]!;
  await scan();
  expect(texts()).toEqual(['Plan.']);
  await allow(id, 'work/mật khẩu.txt');
  await scan();
  expect(texts()).toEqual(['Invented words.', 'Plan.']);
});

test('the name of a closed file reaches no model, no log and no activity', async () => {
  app.close();
  const studio = fakeStudio({ loaded: 32_768 }), sent: string[] = [];
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: (input, init) => { sent.push(String(init?.body ?? '')); return studio.fetcher(input, init); } });
  app.store.setSetting('default.ask.provider', 'lmstudio');
  app.store.setSetting('default.ask.model', MODEL);
  const { root, id } = await connect({ 'plan.md': 'The harbour plan.', 'Zebrafinch passwords.txt': 'Quillwort.', 'work/zebrafinch.pem': 'Quillwort.' });
  await call('PUT', '/api/mind/settings', { ai: true });
  const ask = () => call('POST', '/api/collections/mind-library/ask', { provider: 'lmstudio', model: MODEL, question: 'Which files are in the harbour folder?' });
  const look = async () => { await app.mind.run(true); await ask(); };
  await look();
  // One goes away, cannot be let in meanwhile, and comes back.
  renameSync(join(root, 'Zebrafinch passwords.txt'), join(root, '..', 'away.txt'));
  await look();
  await expect(allow(id, 'Zebrafinch passwords.txt')).rejects.toThrow('not_found');
  renameSync(join(root, '..', 'away.txt'), join(root, 'Zebrafinch passwords.txt'));
  // Let in and taken back before Lumen looked again.
  for (const allowed of [true, false]) await allow(id, 'work/zebrafinch.pem', allowed);
  await look();
  expect(events(id).map((event) => event.kind)).toContain('missing');

  const secret = /zebrafinch|quillwort/i;
  // Both the work in the background and the chat did send something.
  const background = studio.state.chats.filter((body) => !JSON.stringify(body).includes('Which files are in'));
  expect(background.length).toBeGreaterThan(0);
  expect(studio.state.chats.length - background.length).toBe(3);
  expect(sent.join('\n')).toContain('harbour plan');
  expect(sent.join('\n')).not.toMatch(secret);
  expect(JSON.stringify(app.logger.list({ limit: 1_000 }))).not.toMatch(secret);
  // In the database it is in the list of files and nowhere else.
  const tables = (app.store.db.query("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as { name: string }[]).map(({ name }) => name);
  const holds = tables.filter((name) => app.store.db.query(`SELECT * FROM "${name}"`).values().flat()
    .some((value) => secret.test(value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : String(value))));
  expect(holds).toEqual(['mind_files']);
});

test('undoing an import and putting it back leaves a closed file closed and one that was let in open', async () => {
  const { root, id } = await readBefore();
  put(root, { 'token.txt': 'Let in.', 'mật khẩu.txt': 'Never read.' });
  await scan();
  await allow(id, 'token.txt');
  await scan();
  const before = { texts: texts(), files: (await found(id)).files.map(({ path, reason }) => [path, reason]).sort() };
  expect(before.texts).toEqual(['Invented words.', 'Let in.', 'Plan.']);
  const { token, deleted } = await call<{ token: string; deleted: number }>('GET', `/api/mind/sources/${id}/removal`);
  expect(deleted).toBe(3);
  await call('POST', `/api/mind/sources/${id}/undo`, { seen: token });
  expect(texts()).toEqual([]);
  expect(settings()).toHaveLength(1);
  put(root, { 'Passwords 2024.txt': 'Changed, and never read.', 'token.txt': 'Let in, newer.' });
  await app.mind.sources.putBack(id);
  await scan();
  expect(texts()).toEqual(['Invented words.', 'Let in, newer.', 'Plan.']);
  expect((await found(id)).files.map(({ path, reason }) => [path, reason]).sort()).toEqual(before.files);
  // Disconnecting an undone import with a file let in leaves neither setting behind.
  await call('POST', `/api/mind/sources/${id}/undo`, { seen: (await call<{ token: string }>('GET', `/api/mind/sources/${id}/removal`)).token });
  await call('DELETE', `/api/mind/sources/${id}`);
  expect(app.store.db.query("SELECT key FROM meta WHERE key LIKE 'setting.mind.%' AND key LIKE ?").all(`%${id}`)).toEqual([]);
});
