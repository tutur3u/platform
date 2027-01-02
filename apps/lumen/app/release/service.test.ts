// Explicit proof of the compiled native Mac program. No web page or model.
import { expect, test } from 'bun:test';
import { createInterface } from 'node:readline';
import { createServer } from 'node:net';
import { pdfFile, says as pdfLine } from '../test/pdf-files';
import { Database } from 'bun:sqlite';
import { serviceOrigin, serviceURL } from '../test/service-endpoint';
import { openApp, openProject } from '../src/app';
import { contract } from '../src/service-contract';
import { transferToWorker } from '../src/desktop/verified';
import { keepCrashCopy, rotateCrashCopies } from '../src/db/crash-copy';
import { checkData, checkedFile } from '../src/db/preflight';
import { openDatabase } from '../src/db/database';
import { observedChat, type ChatDetail } from '../src/chat/types';
import { ProjectKeys } from '../src/shared/keys';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Catalog, WORKSPACE_MIGRATION } from '../src/workspaces/catalog';
import { closeSync, constants, fstatSync, openSync, existsSync, readdirSync, linkSync, lstatSync, symlinkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, watch, writeFileSync, writeSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const program = resolve(import.meta.dir, `../dist/service/lumen-darwin-${process.arch}`);
const environment = (home: string) => ({
  HOME: home, TMPDIR: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  LUMEN_HOME: join(home, 'data'), LUMEN_KEYCHAIN: 'off', LUMEN_OFFLINE: '1',
});

async function fixture(run: (dir: string) => Promise<void>) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'service-test-')));
  try {
    mkdirSync(join(dir, 'data'), { mode: 0o700 });
    await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function launch(dir: string) {
  const log = join(dir, crypto.randomUUID() + '.log');
  const child = spawn(program, ['desktop-guardian', '0', 'off', log], {
    cwd: '/', env: environment(dir), stdio: ['pipe', 'pipe', 'pipe'],
  });
  let output = '', errors = '';
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  child.stderr.on('data', chunk => { errors += chunk.toString(); });
  const done = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { child, done, pid: () => Number(output.trim()), clean: () => {
    expect(/^\d+\n$/.test(output)).toBe(true);
    expect(errors.length).toBe(0);
    const content = readFileSync(log, 'utf8');
    const token = join(dir, 'data', 'session-token');
    expect(content.includes('#token=')).toBe(false);
    if (existsSync(token)) expect(content.includes(readFileSync(token, 'utf8').trim())).toBe(false);
  } };
}

type Note = { pid: number; port: number; open: boolean };
async function session(dir: string, check: (address: string, token: string) => Promise<void>) {
  const home = join(dir, 'data'), notePath = join(home, 'lumen.pid');
  const service = launch(dir);
  const watcher = watch(home);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let again: ReturnType<typeof setInterval> | undefined;
  let stage = 'startup';
  let failure: { error: unknown } | undefined;
  try {
    const noted = new Promise<void>((ready, reject) => {
      const read = () => { if (existsSync(notePath)) ready(); };
      timer = setTimeout(() => reject(new Error('No instance note')), 30000);
      watcher.on('change', read);
      watcher.on('error', reject);
      again = setInterval(read, 50);
      read();
    });
    await Promise.race([noted, service.done.then(() => { throw new Error('Guardian stopped early'); })]);
    stage = 'instance';
    const note = JSON.parse(readFileSync(notePath, 'utf8')) as Note;
    expect(note.open).toBe(false);
    expect(note.pid).toBeGreaterThan(1);
    const address = serviceOrigin(note.port);
    const token = readFileSync(join(home, 'session-token'), 'utf8').trim();
    expect(/^[\w-]{43}$/.test(token)).toBe(true);
    stage = 'API';
    await check(address, token);
    expect(service.pid()).toBe(note.pid);
  } catch (error) {
    failure = { error };
  }
  clearTimeout(timer);
  clearInterval(again);
  try { watcher.close(); } catch (error) { failure ??= { error }; }
  try { service.child.stdin.end(); } catch (error) { failure ??= { error }; }
  try {
    const exit = await service.done;
    if (failure || exit !== 0) console.error('service session', stage, 'guardian exit', exit);
    expect(exit).toBe(0);
    service.clean();
    expect(existsSync(notePath)).toBe(false);
    expect(service.pid()).toBeGreaterThan(1);
    expect(() => process.kill(service.pid(), 0)).toThrow();
  } catch (error) {
    if (failure) console.error('service cleanup also failed');
    failure ??= { error };
  }
  if (failure) throw failure.error;
}

function ask(address: string, path: string, token?: string, options: { headers?: Record<string, string>; method?: string; body?: string } = {}) {
  return fetch(serviceURL(address, path), { ...options, redirect: 'manual', signal: AbortSignal.timeout(10000),
    headers: { ...(token ? { 'x-lumen-token': token } : {}), ...options.headers } });
}

test('the build record identifies the executable independently of its metadata', () => {
  const bytes = readFileSync(program);
  const record = JSON.parse(readFileSync(program + '.json', 'utf8'));
  const sourceCommit = process.env.EXPECTED_SOURCE_COMMIT;
  expect(sourceCommit).toMatch(/^[a-f0-9]{40}$/);
  expect(record.commit).toBe(sourceCommit);
  expect(record).toEqual({
    commit: sourceCommit, target: `darwin-${process.arch}`,
    sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length, contract,
  });
});

test('one complete NUL-terminated notice section with actual licence texts', () => {
  expect(typeof document).toBe('undefined');
  const bytes = readFileSync(program), title = 'Open-source notices for Lumen ';
  const start = bytes.indexOf(title), end = bytes.indexOf(0, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  expect(bytes.includes(title, start + 1)).toBe(false);
  const text = bytes.toString('utf8', start, end);
  expect(text.startsWith(title + 'service')).toBe(true);
  expect(text.includes('='.repeat(78))).toBe(true);
  expect(text.includes('Bun 1.4.4')).toBe(true);
  expect(text.includes('Permission is hereby granted')).toBe(true);
});

test('no implicit home, browser, standalone CLI or independent updater', () => fixture(async dir => {
  for (const args of [['start'], ['update'], ['desktop', 'install'], ['mcp'], ['setup']]) {
    const call = spawnSync(program, args, { cwd: '/', env: environment(dir), timeout: 10000 });
    expect(call.status).toBe(1);
    expect(call.stdout.length).toBe(0);
  }
  const { LUMEN_HOME: _, ...env } = environment(dir);
  const call = spawnSync(program, ['start', '--port', '0', '--no-open'], { cwd: '/', env, timeout: 10000 });
  expect(call.status).toBe(1);
  expect(existsSync(join(dir, '.lumen'))).toBe(false);
  expect(existsSync(join(dir, 'data', 'lumen.db'))).toBe(false);
}), 75000);

test('cold authenticated Chat, no document, saved history, restart and token rotation', () => fixture(async dir => {
  let previous = '';
  const data = join(dir, 'data');
  const id = crypto.randomUUID();
  await session(dir, async (address, token) => {
    previous = token;
    // The compiled child is a different process. The first schema checkpoint
    // must have completed before publishing its session.
    expect(readFileSync(join(data, 'lumen.db')).readUInt32BE(60)).toBe(23);
    for (const path of ['/api/meta', '/api/chat', '/api/answers', '/api/workspaces']) {
      expect((await ask(address, path)).status).toBe(401);
      expect((await ask(address, path, 'invalid')).status).toBe(401);
      const cross = await ask(address, path, token, { headers: { origin: 'https://example.invalid' } });
      expect(cross.status).toBe(403);
      expect(cross.headers.has('access-control-allow-origin')).toBe(false);
    }
    for (const path of ['/', '/index.html', '/project/' + id, '/assets/app.js', '/assets/app.css',
      '/assets/worker.js', '/assets/pdf-frame.html', '/assets/licences.txt', '/api/update/status']) {
      const reply = await ask(address, path, token);
      expect(reply.status).toBe(404);
      expect(reply.headers.has('location')).toBe(false);
      expect(reply.headers.get('content-type')).toContain('application/json');
    }
    for (const path of ['/api/desktop/install', '/api/update/run']) {
      expect((await ask(address, path, token, { method: 'POST' })).status).toBe(404);
    }
    const wrongHost = await new Promise<number | undefined>((resolve, reject) => {
      const call = request(serviceURL(address, '/api/meta'), {
        headers: { host: 'example.invalid', 'x-lumen-token': token },
        agent: false, signal: AbortSignal.timeout(10000),
      }, response => {
        response.resume();
        resolve(response.statusCode);
      });
      call.on('error', reject);
      call.end();
    });
    expect(wrongHost).toBe(403);
    const unauthenticated = await ask(address, '/');
    expect(unauthenticated.status).toBe(404);
    expect(unauthenticated.headers.has('location')).toBe(false);
    expect(unauthenticated.headers.get('content-type')).toContain('application/json');
    const meta = await (await ask(address, '/api/meta', token)).json() as Record<string, unknown>;
    expect(meta.desktopService).toBe(1);
    expect(meta.background).toBe(false);
    expect(meta.format).toBe(23);
    expect(meta.contract).toEqual(contract);
    expect(meta).not.toHaveProperty('version');
    expect(meta.features).toContain('offline');
    expect(realpathSync(String(meta.dataDir))).toBe(realpathSync(data));
    expect(JSON.stringify(meta).includes(token)).toBe(false);
    const projects = await (await ask(address, '/api/workspaces', token)).json() as { root: string };
    expect(typeof projects.root).toBe('string');
    for (const path of ['/api/chat', '/api/answers', '/api/held']) {
      const response = await ask(address, path, token, { headers: { 'x-lumen-project': projects.root } });
      expect(response.status).toBe(200);
      expect(Array.isArray(await response.json())).toBe(true);
    }
    // The packed list is in the program. It is for the choice of a model only, and nothing of it is written.
    const picker = await ask(address, '/api/models/choices', token, { headers: { 'x-lumen-project': projects.root } });
    expect(picker.status).toBe(200);
    const { catalogSource, catalogUpdatedAt } = await picker.json() as { catalogSource?: string; catalogUpdatedAt?: number };
    expect({ catalogSource, catalogUpdatedAt }).toEqual({ catalogSource: 'packed', catalogUpdatedAt: 1798281810000 });
    const catalog = await ask(address, '/api/models/catalog', token, { headers: { 'x-lumen-project': projects.root } });
    expect(await catalog.json()).toEqual({ updatedAt: 0, models: [] });
    expect(existsSync(join(data, 'model-catalog.json'))).toBe(false);
    const foreign = await ask(address, '/api/chat', token, { headers: { 'x-lumen-project': crypto.randomUUID() } });
    expect(foreign.ok).toBe(false);
    const draft = await ask(address, '/api/chat', token, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-lumen-project': projects.root }, body: '{}',
    });
    expect(draft.status).toBe(200);
    expect((await draft.json() as { draft: boolean }).draft).toBe(true);
  });
  // Seed only the private fixture while stopped. No request for a model.
  const db = new Database(join(data, 'lumen.db'), { readwrite: true });
  try {
    db.query('INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, ?, ?, 1, 1)')
      .run(id, 'Harbour', JSON.stringify({ kind: 'all' }));
    db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, 'When?', 'At noon.', '[]', 'sample', 'sample', 1)")
      .run(crypto.randomUUID(), id);
  } finally { db.close(); }
  await session(dir, async (address, token) => {
    expect(previous === token).toBe(false);
    expect((await ask(address, '/api/chat', previous)).status).toBe(401);
    const list = await (await ask(address, '/api/chat', token)).json() as { id: string }[];
    expect(list.map(item => item.id)).toEqual([id]);
    const detail = await (await ask(address, '/api/chat/' + id, token)).json() as { turns: { answer: string }[] };
    expect(detail.turns[0]?.answer).toBe('At noon.');
  });
  expect(existsSync(join(dir, '.lumen'))).toBe(false);
}), 120000);

for (const broken of ['missing', 'damaged'] as const) {
  test(broken + ' data exits 74 through the guardian without replacement', () => fixture(async dir => {
    const file = join(dir, 'data', 'lumen.db');
    writeFileSync(join(dir, 'data', 'session-token'), 'previous');
    if (broken === 'damaged') writeFileSync(file, 'broken');
    const service = launch(dir);
    const deadline = setTimeout(() => service.child.stdin.end(), 30000);
    try { expect(await service.done).toBe(74); }
    finally { clearTimeout(deadline); service.child.stdin.end(); }
    service.clean();
    expect(existsSync(join(dir, 'data', 'lumen.pid'))).toBe(false);
    expect(readFileSync(join(dir, 'data', 'session-token'), 'utf8')).toBe('previous');
    if (broken === 'damaged') expect(readFileSync(file, 'utf8')).toBe('broken');
    else expect(existsSync(file)).toBe(false);
  }), 45000);
}

for (const kind of ['empty', 'header'] as const) {
  for (const used of [false, true]) {
    test('interrupted ' + kind + (used ? ' after use is refused' : ' first creation recovers'), () => fixture(async dir => {
      const path = join(dir, 'data', 'lumen.db');
      if (kind === 'empty') writeFileSync(path, '');
      else header(path);
      if (used) {
        writeFileSync(join(dir, 'data', 'session-token'), 'previous');
        await refused(dir, 74);
        expect(readFileSync(join(dir, 'data', 'session-token'), 'utf8')).toBe('previous');
      } else {
        await session(dir, async (address, token) => {
          const meta = await (await ask(address, '/api/meta', token)).json() as { format: number };
          expect(meta.format).toBe(23);
        });
      }
    }), 60000);
  }
}

async function refused(dir: string, code: number) {
  const home = join(dir, 'data');
  const before = snapshot(home);
  const service = launch(dir);
  const deadline = setTimeout(() => service.child.stdin.end(), 30000);
  try { expect(await service.done).toBe(code); }
  finally { clearTimeout(deadline); service.child.stdin.end(); }
  service.clean();
  expect(snapshot(home)).toEqual(before);
}

test('a newer database stays byte-identical and is not reported missing', () => fixture(async dir => {
  const db = new Database(join(dir, 'data', 'lumen.db'), { create: true });
  try { db.run('PRAGMA user_version = 24'); } finally { db.close(); }
  await refused(dir, 1);
  await refused(dir, 1);
}), 90000);

const suffixes = ['', '-wal', '-shm', '-journal'];
function snapshot(folder: string) {
  return [...suffixes.map(s => 'lumen.db' + s), 'lumen.pid', 'session-token'].map(name => {
    const path = join(folder, name);
    let fd: number;
    try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    try {
      const info = fstatSync(fd);
      if (!info.isFile()) throw new Error('Invalid snapshot file');
      return [info.ino, info.mode, info.nlink, createHash('sha256').update(readFileSync(fd)).digest('hex')];
    } finally { closeSync(fd); }
  });
}

function header(path: string) {
  const db = new Database(path, { create: true });
  try { db.run('PRAGMA journal_mode = WAL'); } finally { db.close(); }
  const bytes = readFileSync(path);
  expect(bytes[18]).toBe(2);
  expect(bytes.readUInt32BE(60)).toBe(0);
  // macOS may retain both files after close. This fixture needs the header alone.
  rmSync(path + '-wal', { force: true });
  rmSync(path + '-shm', { force: true });
}

for (const kind of ['missing', 'empty', 'header']) {
  test('a stale note alone prevents replacement twice, ' + kind, () => fixture(async dir => {
    const home = join(dir, 'data'), path = join(home, 'lumen.db');
    if (kind === 'empty') writeFileSync(path, '');
    if (kind === 'header') header(path);
    writeFileSync(join(home, 'lumen.pid'), JSON.stringify({
      pid: 2147483647, port: 49999, open: false, startedAt: '2000-01-01T00:00:00.000Z',
    }));
    await refused(dir, 74);
    await refused(dir, 74);
    expect(existsSync(join(home, 'session-token'))).toBe(false);
  }), 75000);
}

for (const suffix of suffixes) {
  test('a hard link prevents SQLite access to lumen.db' + suffix, () => fixture(async dir => {
    const path = join(dir, 'data', 'lumen.db');
    if (suffix) header(path);
    const other = join(dir, 'linked');
    writeFileSync(other, '', { mode: 0o640 });
    linkSync(other, path + suffix);
    await refused(dir, 74);
  }), 45000);
}

for (const suffix of ['-wal', '-journal']) {
  test('unresolved writes beside a format-zero file stay intact ' + suffix, () => fixture(async dir => {
    const path = join(dir, 'data', 'lumen.db');
    header(path);
    writeFileSync(path + suffix, 'unfinished');
    await refused(dir, 74);
  }), 45000);
}

test('an interrupted initialization never publishes a project or workspace', () => fixture(async dir => {
  const db = new Database(':memory:');
  try {
    db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);' + WORKSPACE_MIGRATION);
    const catalog = new Catalog(db, join(dir, 'data'), {
      read() { throw new Error('no children to read'); },
      initialize(_root, _id, folder) {
        writeFileSync(join(folder, 'lumen.db'), 'partial');
        throw new Error('interrupted initialization');
      },
    });
    const before = catalog.list();
    expect(() => catalog.create({ name: 'Studio', project: 'Harbour' })).toThrow('interrupted initialization');
    expect(catalog.list()).toEqual(before);
  } finally { db.close(); }
}));

test('first use, rollback and partial restores keep affected projects closed and others usable', () => fixture(async dir => {
  const home = join(dir, 'data');
  const folder = (id: string) => join(home, 'projects', id);
  const chat = (address: string, token: string, id: string) =>
    ask(address, '/api/chat', token, { headers: { 'x-lumen-project': id } });
  let missing = '', orphan = '', linked = '', good = '', gone = '';
  await session(dir, async (address, token) => {
    async function create(name: string) {
      const response = await ask(address, '/api/workspaces', token, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, project: name }),
      });
      expect(response.status).toBe(200);
      const { id } = await response.json() as { id: string };
      expect(/^[0-9a-f-]{36}$/.test(id)).toBe(true);
      expect(existsSync(join(folder(id), 'lumen.db'))).toBe(true);
      return id;
    }
    missing = await create('Harbour');
    orphan = await create('Garden');
    linked = await create('Lighthouse');
    good = await create('Hillside');
    gone = await create('Field');
  });
  // Save the root before opening any project, then simulate restoring only
  // that earlier catalog after use by another build.
  const root = join(home, 'lumen.db');
  const earlier = readFileSync(root);
  const copy = join(dir, 'saved-root.db');
  writeFileSync(copy, earlier);
  const saved = new Database(pathToFileURL(copy).href + '?immutable=1', 0x41);
  try {
    for (const id of [missing, orphan, linked, good, gone]) {
      expect(!!saved.query('SELECT 1 FROM local_projects WHERE id = ?').get(id)).toBe(true);
    }
  } finally { saved.close(); }
  await session(dir, async (address, token) => {
    for (const id of [missing, orphan, linked, good]) expect((await chat(address, token, id)).status).toBe(200);
  });
  for (const suffix of suffixes.slice(1)) rmSync(root + suffix, { force: true });
  writeFileSync(root, earlier);
  for (const id of [missing, orphan]) {
    // Even losing every trace in an existing directory does not authorize creation.
    rmSync(folder(id), { recursive: true });
    mkdirSync(folder(id), { mode: 0o700 });
  }
  writeFileSync(join(folder(orphan), 'lumen.db-wal'), 'prior writes');
  linkSync(join(folder(linked), 'lumen.db'), join(dir, 'linked'));
  rmSync(folder(gone), { recursive: true });
  const affected = [missing, orphan, linked, gone];
  const before = affected.map(id => snapshot(folder(id)));
  await session(dir, async (address, token) => {
    expect((await ask(address, '/api/workspaces', token)).status).toBe(200);
    for (const id of affected) {
      const reply = await chat(address, token, id);
      expect(reply.status).toBe(409);
      const body = await reply.json() as { error: string; detail: string };
      expect(body.error).toBe('project_database_unavailable');
      expect(body.detail).toContain('Do not replace');
    }
    expect((await chat(address, token, good)).status).toBe(200);
    expect((await ask(address, '/api/chat', token)).status).toBe(200);
  });
  expect(affected.map(id => snapshot(folder(id)))).toEqual(before);
  expect(existsSync(folder(gone))).toBe(false);
}), 150000);

// Use a copy of the stopped main file to check what a restore without the WAL contains.
function storedChat(path: string) {
  const id = crypto.randomUUID();
  const db = new Database(path, { readwrite: true, create: false });
  try {
    db.query('INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, ?, ?, 1, 1)')
      .run(id, 'Pier', JSON.stringify({ kind: 'all' }));
    db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, 'When?', 'At noon.', '[]', 'sample', 'sample', 1)")
      .run(crypto.randomUUID(), id);
    db.run('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally { db.close(); }
  for (const suffix of ['-wal', '-shm']) rmSync(path + suffix, { force: true });
  return id;
}

async function makeChild(address: string, token: string, name = 'Estuary') {
  const response = await ask(address, '/api/workspaces', token, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, project: 'Island' }),
  });
  expect(response.status).toBe(200);
  const { id } = await response.json() as { id: string };
  expect(/^[0-9a-f-]{36}$/.test(id)).toBe(true);
  return id;
}

test('authenticated recovery entries follow each child opened after startup', () => fixture(async dir => {
  const home = join(dir, 'data');
  const ids: string[] = [];
  await session(dir, async (address, token) => {
    for (const name of ['Island', 'Mountain']) ids.push(await makeChild(address, token, name));
  });
  const children = ids.map(projectId => {
    const folder = join(home, 'projects', projectId);
    const path = join(folder, 'lumen.db');
    const chat = storedChat(path);
    const main = readFileSync(path), wal = Buffer.alloc(128, 77);
    writeFileSync(path + '-wal', wal);
    return { projectId, folder, chat, main, wal, before: snapshot(folder) };
  });
  await session(dir, async (address, token) => {
    const meta = async () => {
      const reply = await ask(address, '/api/meta', token);
      expect(reply.status).toBe(200);
      return await reply.json() as { recovery?: string; recoveries?: unknown };
    };
    expect((await meta()).recovery).toBeUndefined();
    expect((await ask(address, '/api/workspaces', token)).status).toBe(200);
    expect((await meta()).recoveries).toBeUndefined();
    const expected: { projectId: string; copyId: string }[] = [];
    for (const { projectId, folder, chat, main, wal, before } of children) {
      expect(snapshot(folder)).toEqual(before);
      const open = () => ask(address, '/api/chat/' + chat, token, { headers: { 'x-lumen-project': projectId } });
      const reply = await open();
      expect(reply.status).toBe(200);
      expect((await reply.json() as ChatDetail).turns[0]!.answer).toBe('At noon.');
      const root = join(folder, 'crash-copies');
      const copies = readdirSync(root);
      expect(copies).toHaveLength(1);
      const copyId = copies[0]!;
      expect(copyId).toMatch(/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[a-zA-Z0-9]{6}$/);
      expected.push({ projectId, copyId });
      expect((await meta()).recovery).toBe('copy_kept');
      expect((await meta()).recoveries).toEqual(expected);
      expect((await open()).status).toBe(200);
      expect((await meta()).recoveries).toEqual(expected);
      expect(readFileSync(join(root, copyId, 'lumen.db')).equals(main)).toBe(true);
      expect(readFileSync(join(root, copyId, 'lumen.db-wal')).equals(wal)).toBe(true);
    }
    expect(existsSync(join(home, 'crash-copies'))).toBe(false);
  });
}), 90000);

for (const side of ['absent', 'empty WAL', 'shm only']) {
  test('stored root and child chats survive ' + side + ' with URI characters', () => fixture(async parent => {
    const dir = join(parent, 'space ?#%');
    const home = join(dir, 'data');
    mkdirSync(home, { recursive: true, mode: 0o700 });
    let id = '';
    await session(dir, async (address, token) => { id = await makeChild(address, token); });
    const child = join(home, 'projects', id);
    const folders = [home, child];
    const chats = folders.map(folder => {
      const path = join(folder, 'lumen.db');
      const chat = storedChat(path);
      if (side === 'empty WAL') writeFileSync(path + '-wal', '');
      if (side === 'shm only') writeFileSync(path + '-shm', Buffer.alloc(32768));
      return chat;
    });
    for (const folder of folders) {
      const beforeRead = snapshot(folder);
      expect(checkData(join(folder, 'lumen.db'), folder === home, false,
        db => !!db.query('SELECT 1 FROM chat_turns').get())).toBe(true);
      expect(snapshot(folder)).toEqual(beforeRead);
    }
    const before = snapshot(child);
    await session(dir, async (address, token) => {
      expect((await ask(address, '/api/workspaces', token)).status).toBe(200);
      expect(snapshot(child)).toEqual(before);
      for (const [index, chat] of chats.entries()) {
        const reply = await ask(address, '/api/chat/' + chat, token, index ? { headers: { 'x-lumen-project': id } } : {});
        expect(reply.status).toBe(200);
        const turn = (await reply.json() as ChatDetail).turns[0]!;
        expect(turn.answer).toBe('At noon.');
        if (index) {
          const copy = await ask(address, '/api/chat/' + chat + '/copy', token, {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-lumen-project': id },
            body: JSON.stringify({ id: turn.id, createdAt: turn.createdAt }),
          });
          expect(copy.status).toBe(200);
        }
      }
      // The second chat was committed only in the live child's WAL.
      expect(lstatSync(join(child, 'lumen.db-wal')).size).toBeGreaterThan(32);
      const contents = await ask(address, '/api/workspaces/' + id + '/contents', token);
      expect(contents.status).toBe(200);
      expect((await contents.json() as { chats: number }).chats).toBe(2);
      if (side === 'absent') {
        const headers = { 'content-type': 'application/json' };
        expect((await ask(address, '/api/workspaces/' + id + '/delete', token, {
          method: 'POST', headers, body: JSON.stringify({ name: 'Island' }),
        })).status).toBe(200);
        expect((await ask(address, '/api/deleted-projects/' + id + '/restore', token, {
          method: 'POST', headers, body: '{}',
        })).status).toBe(200);
        const again = await ask(address, '/api/chat', token, { headers: { 'x-lumen-project': id } });
        expect(again.status).toBe(200);
        expect(await again.json()).toHaveLength(2);
      }
    });
  }), 90000);
}

test('the WAL takes precedence over an older main file for a newer format', () => fixture(async dir => {
  const path = join(dir, 'data', 'lumen.db');
  await session(dir, async () => {});
  const db = new Database(path, { readwrite: true, create: false });
  try {
    db.run('PRAGMA wal_checkpoint(TRUNCATE)');
    db.run('PRAGMA wal_autocheckpoint = 0');
    db.run('PRAGMA user_version = 24');
    expect(readFileSync(path).readUInt32BE(60)).toBe(23);
    expect((db.query('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(24);
    expect(readFileSync(path + '-wal').length).toBeGreaterThan(32);
    const before = snapshot(join(dir, 'data'));
    const service = launch(dir);
    const deadline = setTimeout(() => service.child.stdin.end(), 30000);
    try { expect(await service.done).toBe(1); }
    finally { clearTimeout(deadline); service.child.stdin.end(); }
    service.clean();
    // A normal WAL reader can change the shared-memory read marks only.
    const after = snapshot(join(dir, 'data'));
    expect(after.filter((_, i) => i !== 2)).toEqual(before.filter((_, i) => i !== 2));
  } finally { db.close(); }
}), 75000);


// The only model endpoint in this proof is a counted loopback stand-in.
test('saved automatic work stays paused across projects, explicit local Chat still answers', () => fixture(async dir => {
  let requests = 0, answers = 0, keySent = false;
  const model = 'gemma4:e4b-it-qat';
  const invented = 'fixture-' + crypto.randomUUID();
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      requests++;
      const path = new URL(request.url).pathname;
      const body = await request.text();
      if (JSON.stringify([...request.headers]).includes(invented) || body.includes(invented)) keySent = true;
      if (path === '/api/tags') return Response.json({ models: [{ name: model, size: 4096 }, { name: 'tiny-embed', size: 4096 }] });
      if (path === '/api/ps') return Response.json({ models: [{ name: model, size: 4096, context_length: 8192 }] });
      if (path === '/api/show') return Response.json({ capabilities: [body.includes('tiny-embed') ? 'embedding' : 'completion'], details: { format: 'gguf' } });
      if (path === '/api/generate') return Response.json({ done: true });
      if (path === '/api/embed') {
        const input = JSON.parse(body).input as string[];
        return Response.json({ embeddings: input.map(() => [0.5, 0.5]) });
      }
      if (path === '/api/chat' || path === '/v1/chat/completions') {
        answers++;
        const message = { role: 'assistant', content: 'High water is at six.' };
        if (path.startsWith('/v1/')) return Response.json({ choices: [{ index: 0, message, finish_reason: 'stop' }],
          usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 } });
        return new Response([{ message }, { message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 12, eval_count: 3 }]
          .map(row => JSON.stringify(row) + '\n').join(''), { headers: { 'content-type': 'application/x-ndjson' } });
      }
      return new Response('', { status: 404 });
    },
  });
  try {
    const home = join(dir, 'data');
    let id = '';
    await session(dir, async (address, token) => { id = await makeChild(address, token); });
    const child = join(home, 'projects', id);
    const expired = crypto.randomUUID();
    const trash = join(home, 'projects', expired);
    mkdirSync(trash);
    writeFileSync(join(trash, 'kept'), 'present');
    const settings = {
      'mind.running': 'true', 'mind.ai': 'true', 'default.ask.provider': 'ollama', 'default.ask.model': model,
      'embeddings.provider': 'ollama', 'embeddings.model': 'tiny-embed',
      'local.ollama.baseURL': 'http://127.0.0.1:' + server.port + '/v1',
    };
    const root = openApp(home, { pauseBackground: true });
    try {
      root.store.setSetting('projects.deleted', JSON.stringify([{
        id: expired, name: 'Past', workspace: 'Pier', workspaceId: crypto.randomUUID(), deletedAt: 1,
      }]));
      const other = openProject(child, { pauseBackground: true }, { home, store: root.store, secrets: root.secrets });
      try {
        for (const project of [root, other]) {
          for (const [key, value] of Object.entries(settings)) project.store.setSetting(key, value);
          expect(project.mind.settings().ai).toBe(true);
          project.store.createRecords('default-notes', [{ title: 'Tide chart' }]);
          const source = join(dir, crypto.randomUUID());
          mkdirSync(source);
          writeFileSync(join(source, 'note.txt'), 'An unscanned entry');
          await project.mind.sources.connect([source]);
          await project.secrets.useFile();
          await project.secrets.set('openai', invented);
          expect(await project.secrets.has('openai')).toBe(true);
          const keys = new ProjectKeys(project.store, project.secrets, undefined, true);
          await expect(keys.get('openai', 'background')).rejects.toMatchObject({ code: 'background_paused' });
        }
      } finally { other.close(); }
    } finally { root.close(); }

    const state = (folder: string) => {
      const db = new Database(join(folder, 'lumen.db'), { readwrite: true, create: false });
      try {
        const rows = db.query("SELECT key, value FROM meta WHERE key LIKE 'setting.%mind.%' OR key LIKE 'setting.%embeddings.%' OR key LIKE 'setting.%default.ask.%' OR key = 'setting.projects.deleted' ORDER BY key").all();
        expect(db.query('SELECT 1 FROM mind_sources WHERE scanned_at IS NULL AND paused = 0').all()).toHaveLength(1);
        expect(db.query('SELECT 1 FROM mind_files LIMIT 1').get()).toBeNull();
        expect(db.query('SELECT 1 FROM embeddings LIMIT 1').get()).toBeNull();
        return createHash('sha256').update(JSON.stringify([rows, db.query('SELECT count(*) AS n FROM audit_events').get()])).digest('hex');
      } finally { db.close(); }
    };
    const before = [home, child].map(state);
    expect(requests).toBe(0);
    await session(dir, async (address, token) => {
      const meta = await (await ask(address, '/api/meta', token)).json() as { background: boolean };
      expect(meta.background).toBe(false);
      for (const project of ['', id]) {
        const headers: Record<string, string> = project ? { 'x-lumen-project': project } : {};
        expect((await ask(address, '/api/chat', token, { headers })).status).toBe(200);
        for (const path of ['/api/mind/run', '/api/mind/read', '/api/work/again']) {
          expect((await ask(address, path, token, { method: 'POST', headers, body: '{}' })).status).toBe(404);
        }
      }
      // The first automatic index job is immediate. The first mind pass is at 1500 ms.
      await Bun.sleep(2300);
      for (const project of ['', id]) {
        const headers: Record<string, string> = project ? { 'x-lumen-project': project } : {};
        const status = await (await ask(address, '/api/mind/status', token, { headers })).json() as {
          settings: { running: boolean; ai: boolean }; lastPass: unknown; nextPassAt: unknown;
        };
        expect(status.settings.running && status.settings.ai).toBe(true);
        const index = await (await ask(address, '/api/embeddings/status', token, { headers })).json() as { total: number; ready: number };
        expect(index.total).toBeGreaterThan(index.ready);
        expect(status.lastPass).toBeNull();
        expect(status.nextPassAt).toBeNull();
      }
      expect(requests).toBe(0);
      expect((await (await ask(address, '/api/held', token)).json())).toEqual([]);
    });
    expect([home, child].map(state)).toEqual(before);
    expect(readFileSync(join(trash, 'kept'), 'utf8')).toBe('present');
    expect(requests).toBe(0);

    await session(dir, async (address, token) => {
      const headers = { 'content-type': 'application/json' };
      const draft = await ask(address, '/api/chat', token, { method: 'POST', headers, body: '{}' });
      const { id } = await draft.json() as { id: string };
      const path = '/api/chat/' + id;
      const observed = observedChat(await (await ask(address, path, token)).json() as ChatDetail);
      expect(requests).toBe(0);
      const reply = await ask(address, path + '/send', token, { method: 'POST', headers,
        body: JSON.stringify({ question: 'When is high water?', provider: 'ollama', model, observed }) });
      expect(reply.status).toBe(200);
      await reply.arrayBuffer();
      expect(answers).toBeGreaterThan(0);
      const detail = await (await ask(address, path, token)).json() as ChatDetail;
      expect(detail.turns.at(-1)?.answer).toContain('High water is at six.');
      expect(keySent).toBe(false);
    });

    // Positive control on the same invented root. Only the test process uses
    // ordinary unattended mode. No route or switch in the service turns it on.
    const prior = requests;
    const control = openApp(home, { autopilot: true });
    try {
      await Bun.sleep(2800);
      expect(requests).toBeGreaterThan(prior);
      expect(control.db.query('SELECT 1 FROM mind_sources WHERE scanned_at IS NOT NULL').all()).toHaveLength(1);
      expect(keySent).toBe(false);
    } finally { control.close(); }
  } finally { server.stop(true); }
}), 120000);


test('a sidecar appearing during a first look invalidates it', () => fixture(async dir => {
  const path = join(dir, 'data', 'lumen.db');
  header(path);
  expect(() => checkData(path, true, false, () => writeFileSync(path + '-wal', 'changed'))).toThrow();
  expect(readFileSync(path + '-wal', 'utf8')).toBe('changed');
}));

test('a committed first migration still in WAL is seen before the service opens', () => fixture(async dir => {
  const path = join(dir, 'data', 'lumen.db');
  const scratch = join(dir, 'earlier.db');
  header(scratch);
  const reader = new Database(scratch, { readwrite: true, create: false });
  try {
    reader.run('BEGIN');
    reader.query('SELECT * FROM sqlite_master').all();
    const db = openDatabase(scratch);
    try {
      expect(readFileSync(scratch).readUInt32BE(60)).toBe(0);
      for (const suffix of ['', '-wal', '-shm']) writeFileSync(path + suffix, readFileSync(scratch + suffix));
    } finally { db.close(); }
  } finally { reader.close(); }
  writeFileSync(join(dir, 'data', 'session-token'), 'previous');
  await session(dir, async (address, token) => {
    const meta = await (await ask(address, '/api/meta', token)).json() as { format: number };
    expect(meta.format).toBe(23);
  });
}), 60000);

for (const marker of ['kept-data', 'used']) {
  test('sibling ' + marker + ' survives two refusals at every incomplete root state', () => fixture(async dir => {
    const path = join(dir, 'data', 'lumen.db');
    writeFileSync(join(dir, marker), '');
    for (const state of ['missing', 'empty', 'header']) {
      if (state === 'empty') writeFileSync(path, '');
      if (state === 'header') header(path);
      await refused(dir, 74);
      await refused(dir, 74);
      expect(readFileSync(join(dir, marker), 'utf8')).toBe('');
    }
  }), 200000);
}


test('a partial restore with a plausible format and metadata is refused twice', () => fixture(async dir => {
  const path = join(dir, 'data', 'lumen.db');
  const db = new Database(path, { create: true });
  try {
    db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); PRAGMA user_version = 23');
  } finally { db.close(); }
  await refused(dir, 74);
  await refused(dir, 74);
}), 90000);

for (const suffix of ['', '-wal']) for (const alias of ['same', 'hard', 'symbolic']) {
  test('guardian refuses a ' + alias + ' log alias for database' + suffix, () => fixture(async dir => {
    const target = join(dir, 'data', 'lumen.db' + suffix);
    writeFileSync(target, 'preserve this file');
    const log = alias === 'same' ? target : join(dir, 'log');
    if (alias === 'hard') linkSync(target, log);
    if (alias === 'symbolic') symlinkSync(target, log);
    const before = snapshot(join(dir, 'data'));
    const result = spawnSync(program, ['desktop-guardian', '0', 'off', log], {
      env: environment(dir), timeout: 10000, stdio: 'pipe',
    });
    expect(result.status).toBe(1);
    expect(result.stdout.length).toBe(0);
    expect(snapshot(join(dir, 'data'))).toEqual(before);
  }));
}

for (const fault of ['trigger', 'orphan', 'wal']) {
  test('refuse a damaged ' + fault + ' twice without touching the folder', () => fixture(async dir => {
    const home = join(dir, 'data');
    const path = join(home, 'lumen.db');
    const db = openDatabase(path);
    try {
      if (fault === 'trigger') db.exec('DROP TRIGGER usage_daily_record');
      if (fault === 'orphan') {
        db.run('PRAGMA foreign_keys = OFF');
        db.run("INSERT INTO local_projects (id, name, workspace_id, created_at) VALUES ('orphan','Orphan','missing',1)");
      }
    } finally { db.close(); }
    if (fault === 'wal') writeFileSync(path + '-wal', Buffer.alloc(128, 77));
    await refused(dir, fault === 'wal' ? 75 : 74);
    await refused(dir, fault === 'wal' ? 75 : 74);
  }), 90000);
}

test('a reserved empty guardian log is accepted but a replaced log gets no writes', () => fixture(async dir => {
  const log = join(dir, 'engine.log');
  writeFileSync(log, '', { flag: 'wx', mode: 0o600 });
  const target = join(dir, 'data', 'lumen.db');
  writeFileSync(target, 'untouched');
  const start = () => spawnSync(program, ['desktop-guardian', '0', 'off', log], {
    env: environment(dir), timeout: 10000, stdio: 'pipe',
  });
  // The valid reservation reaches the child, which refuses the damaged data.
  expect(start().stdout.toString()).toMatch(/^\d+\n$/);
  rmSync(log);
  symlinkSync(target, log);
  const refused = start();
  expect(refused.status).toBe(1);
  expect(refused.stdout.length).toBe(0);
  expect(readFileSync(target, 'utf8')).toBe('untouched');
}));

for (const lost of ['root', 'catalog', 'trigger body']) {
  test('incomplete restore cannot redirect the original project: ' + lost, () => fixture(async dir => {
    const home = join(dir, 'data');
    let id = '';
    await session(dir, async (address, token) => { id = await makeChild(address, token); });
    const db = new Database(join(home, 'lumen.db'), { readwrite: true, create: false });
    try {
      if (lost === 'trigger body') db.exec('DROP TRIGGER usage_daily_record; CREATE TRIGGER usage_daily_record AFTER INSERT ON ai_usage BEGIN SELECT 1; END;');
      else if (lost === 'catalog') db.exec('DELETE FROM local_projects; DELETE FROM local_workspaces');
      else db.query('DELETE FROM local_projects WHERE id != ?').run(id);
    } finally { db.close(); }
    const child = join(home, 'projects', id);
    const before = snapshot(child);
    await refused(dir, 74);
    await refused(dir, 74);
    expect(snapshot(child)).toEqual(before);
  }), 120000);
}

for (const damage of ['header', 'frame', 'last header', 'both salts', 'no commit', 'none', 'recycled']) {
  test('only chat in a WAL without shared memory: ' + damage, () => fixture(async dir => {
    const path = join(dir, 'data', 'lumen.db');
    const source = join(dir, 'original.db');
    const db = openDatabase(source);
    try {
      db.run('PRAGMA wal_autocheckpoint = 0');
      db.run('PRAGMA wal_checkpoint(TRUNCATE)');
      let previous: Buffer | undefined;
      if (damage === 'recycled') {
        db.exec('CREATE TABLE spare (block BLOB); INSERT INTO spare VALUES (zeroblob(131072))');
        db.run('PRAGMA wal_checkpoint(RESTART)');
        previous = readFileSync(source + '-wal');
        expect(previous.length).toBeGreaterThan(131072);
      }
      db.run("INSERT INTO chat_threads (id,title,scope,created_at,updated_at) VALUES ('one','Only chat','{}',1,1)");
      const wal = readFileSync(source + '-wal');
      expect(wal.length).toBeGreaterThan(56);
      const stride = 24 + wal.readUInt32BE(8);
      if (!previous) expect((wal.length - 32) % stride).toBe(0);
      let last = wal.length - stride;
      if (previous) {
        // RESTART reuses the beginning of the file. Only the current salt pair
        // identifies live frames. The older suffix need not end in a commit.
        const salt = wal.subarray(16, 24);
        expect(salt.equals(previous.subarray(16, 24))).toBe(false);
        let end = 32;
        while (end < wal.length && wal.subarray(end + 8, end + 16).equals(salt)) end += stride;
        expect(end).toBeGreaterThan(32);
        expect(end).toBeLessThan(wal.length);
        expect(wal.subarray(end).equals(previous.subarray(end, wal.length))).toBe(true);
        last = end - stride;
      }
      expect(wal.readUInt32BE(last + 4)).toBeGreaterThan(0);
      if (damage === 'no commit') expect(wal.readUInt32BE(36)).toBe(0);
      if (damage === 'last header') wal.fill(0, last, last + 24);
      if (damage === 'both salts') wal.fill(0, last + 8, last + 16);
      if (damage === 'header') wal[24] = wal[24]! ^ 1;
      if (damage === 'frame') wal[56] = wal[56]! ^ 1;
      writeFileSync(path, readFileSync(source));
      writeFileSync(path + '-wal', damage === 'no commit' ? wal.subarray(0, 32 + stride) : wal);
    } finally { db.close(); }
    expect(existsSync(path + '-shm')).toBe(false);
    if (damage === 'none' || damage === 'recycled') {
      const before = snapshot(join(dir, 'data'));
      expect(checkData(path, true, false, handle => handle.query('SELECT title FROM chat_threads').all()))
        .toEqual([{ title: 'Only chat' }]);
      expect(snapshot(join(dir, 'data'))).toEqual(before);
    } else {
      await refused(dir, 75);
      await refused(dir, 75);
    }
  }), 90000);
}

// Plain SQLite and preflight each see their own copy, without shared memory.
for (const kind of ['empty', 'header only', 'broken header', 'first checksum', 'first salt', 'no commit',
  'old frames', 'partial old', 'torn current', 'bad current checksum', 'damage before commit', 'copy blocked']) {
  test('crash recovery: ' + kind, () => fixture(async dir => {
    const home = join(dir, 'data'), path = join(home, 'lumen.db');
    const source = join(dir, 'source.db'), plain = join(dir, 'plain.db');
    const db = openDatabase(source);
    const insert = (id: string) => db.query('INSERT INTO chat_threads (id,title,scope,created_at,updated_at) VALUES (?, ?, ?, 1, 1)').run(id, id, '{}');
    let wal: Buffer;
    try {
      db.run('PRAGMA wal_autocheckpoint = 0');
      insert('a');
      db.run('PRAGMA wal_checkpoint(TRUNCATE)');
      db.exec('CREATE TABLE spare (block BLOB); INSERT INTO spare VALUES (zeroblob(131072))');
      db.run('PRAGMA wal_checkpoint(RESTART)');
      const previous = readFileSync(source + '-wal');
      insert('b');
      const first = readFileSync(source + '-wal');
      const stride = 24 + first.readUInt32BE(8);
      let end = 32;
      while (end + stride <= first.length && first.subarray(end + 8, end + 16).equals(first.subarray(16, 24))) end += stride;
      expect(end).toBeGreaterThan(32);
      expect(first.readUInt32BE(end - stride + 4)).toBeGreaterThan(0);
      insert('c');
      const next = readFileSync(source + '-wal');
      expect(next.subarray(0, end).equals(first.subarray(0, end))).toBe(true);
      expect(next.subarray(end + 8, end + 16).equals(first.subarray(16, 24))).toBe(true);
      wal = Buffer.from(first.subarray(0, end));
      if (kind === 'empty') wal = Buffer.alloc(0);
      if (kind === 'header only') wal = wal.subarray(0, 32);
      if (kind === 'broken header' || kind === 'copy blocked') wal[24] = wal[24]! ^ 1;
      if (kind === 'no commit') {
        expect(wal.readUInt32BE(36)).toBe(0);
        wal = wal.subarray(0, 32 + stride);
      }
      if (kind === 'first checksum') wal[48] = wal[48]! ^ 1;
      if (kind === 'first salt') wal[40] = wal[40]! ^ 1;
      if (kind === 'old frames' || kind === 'partial old') {
        const length = stride + (kind === 'partial old' ? 13 : 0);
        expect(previous.length).toBeGreaterThanOrEqual(end + length);
        wal = Buffer.concat([wal, previous.subarray(end, end + length)]);
      }
      if (kind === 'torn current') wal = next.subarray(0, end + stride / 2);
      if (kind === 'bad current checksum' || kind === 'damage before commit') {
        wal = kind === 'damage before commit' ? next : next.subarray(0, end + stride);
        wal[end + 16] = wal[end + 16]! ^ 1;
        if (kind === 'damage before commit') {
          let later = false;
          for (let pos = end + stride; pos + stride <= wal.length; pos += stride) {
            if (wal.subarray(pos + 8, pos + 16).equals(wal.subarray(16, 24)) && wal.readUInt32BE(pos + 4)) later = true;
          }
          expect(later).toBe(true);
        }
      }
      for (const target of [path, plain]) {
        writeFileSync(target, readFileSync(source));
        writeFileSync(target + '-wal', wal);
      }
    } finally { db.close(); }
    const before = snapshot(home);
    const titles = (d: Database) => d.query('SELECT title FROM chat_threads ORDER BY title').values().flat();
    const sqlite = new Database(plain, { readonly: true });
    const expected = (() => { try { return titles(sqlite); } finally { sqlite.close(); } })();
    const copy = ['broken header', 'first checksum', 'first salt', 'no commit', 'copy blocked'].includes(kind);
    expect(expected).toEqual(copy || kind === 'empty' || kind === 'header only' ? ['a'] : ['a', 'b']);
    expect(checkData(path, true, false, titles)).toEqual(expected);
    expect(snapshot(home)).toEqual(before);
    const checked = checkedFile(path, true, true);
    expect(checked.recovery).toBe(copy);
    const root = join(home, 'crash-copies');
    if (kind === 'copy blocked') {
      let remaining = lstatSync(path).size;
      expect(() => keepCrashCopy(path, () => true, (fd, buffer, offset, size) => {
        if (!remaining) throw Object.assign(new Error(), { code: 'ENOSPC' });
        remaining -= size;
        return writeSync(fd, buffer, offset, size);
      })).toThrow('recovery_copy_failed');
      expect(remaining).toBe(0);
      expect(readdirSync(root)).toEqual([]);
      rmSync(root, { recursive: true });
      symlinkSync(dir, root);
      const reported: string[] = [];
      expect(() => checked.reserve(id => reported.push(id))).toThrow('recovery_copy_failed');
      expect(reported).toEqual([]);
      await refused(dir, 76);
    } else {
      checked.reserve().close();
      if (copy) {
        const folders = readdirSync(root);
        expect(folders).toHaveLength(1);
        const kept = join(root, folders[0]!);
        expect(lstatSync(kept).mode & 0o777).toBe(0o700);
        for (const name of ['lumen.db', 'lumen.db-wal']) {
          expect(lstatSync(join(kept, name)).mode & 0o777).toBe(0o600);
          expect(readFileSync(join(kept, name)).equals(readFileSync(join(home, name)))).toBe(true);
        }
      } else expect(existsSync(root)).toBe(false);
    }
    expect(snapshot(home)).toEqual(before);
    if (kind === 'broken header') {
      const main = readFileSync(path);
      for (let i = 1; i <= 3; i++) { writeFileSync(path + '-wal', Buffer.concat([wal, Buffer.alloc(i)])); keepCrashCopy(path, () => true); writeFileSync(path + '-wal', wal); }
      rotateCrashCopies(home);
      rotateCrashCopies(home);
      const previous = readdirSync(root).sort();
      expect(previous).toHaveLength(4);
      writeFileSync(join(root, 'unknown'), 'untouched');
      const link = join(root, '2000-01-01T00-00-00.000Z-ABCDEF');
      symlinkSync(dir, link);
      await session(dir, async (address, token) => {
        const meta = await (await ask(address, '/api/meta', token)).json();
        const current = readdirSync(root).filter(name => !previous.includes(name) && name !== 'unknown' && name !== '2000-01-01T00-00-00.000Z-ABCDEF');
        expect(current).toHaveLength(1);
        expect(meta).toMatchObject({ recovery: 'copy_kept', recoveries: [{ projectId: null, copyId: current[0] }] });
      });
      const after = readdirSync(root).filter(name => !['unknown', '2000-01-01T00-00-00.000Z-ABCDEF'].includes(name)).sort();
      expect(after).toHaveLength(3);
      expect(after.slice(0, 2)).toEqual(previous.slice(-2));
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect(readFileSync(join(root, 'unknown'), 'utf8')).toBe('untouched');
      const latest = join(root, after[2]!);
      expect(readFileSync(join(latest, 'lumen.db')).equals(main)).toBe(true);
      expect(readFileSync(join(latest, 'lumen.db-wal')).equals(wal)).toBe(true);
      expect(checkData(path, true, false, titles)).toEqual(['a']);
    }
  }), 60000);
}

test('a Studio entry alone counts as prior data in a child', () => fixture(async dir => {
  const path = join(dir, 'data', 'lumen.db');
  const db = openDatabase(path);
  try {
    db.run("INSERT INTO studio_entries (id,kind,title,body,created_at,updated_at) VALUES ('one','memory','Note','Text',1,1)");
    db.run('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally { db.close(); }
  writeFileSync(path + '-wal', Buffer.alloc(128, 77));
  const before = snapshot(dirname(path));
  expect(checkedFile(path, false, true).recovery).toBe(true);
  expect(snapshot(dirname(path))).toEqual(before);
}));

// These checks simulate the parent's decision. Signed identity and update checks
// belong to the packaged client, which owns the signing requirements.

type Challenge = { kind: string; pid: number; nonce: string };
async function verifiedSession(dir: string, mode: string) {
  const empty = realpathSync(mkdtempSync(join(tmpdir(), 'launch-')));
  const home = join(dir, 'data');
  const before = snapshot(home);
  const child = spawn(program, ['desktop-verified'], {
    cwd: '/', env: { HOME: empty, TMPDIR: empty, LUMEN_OFFLINE: '1', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const done = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  child.stdin.on('error', () => {});
  const timer = setTimeout(() => child.stdin.end(), 45000);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const seen = new Set<string>();
  const answer = (message: unknown) => child.stdin.write(JSON.stringify(message) + '\n');
  async function challenge(kind: string, parent: number) {
    const line = await lines.next();
    if (line.done) throw new Error('Missing launch challenge');
    const request = JSON.parse(line.value) as Challenge;
    expect(Object.keys(request).sort()).toEqual(['kind', 'nonce', 'pid']);
    expect(request.kind).toBe(kind);
    expect(request.nonce).toMatch(/^[a-f0-9]{64}$/);
    expect(seen.has(request.nonce)).toBe(false);
    seen.add(request.nonce);
    expect(request.pid).toBeGreaterThan(1);
    const inspected = spawnSync('/bin/ps', ['-Eww', '-o', 'ppid=,command=', '-p', String(request.pid)], { encoding: 'utf8' });
    expect(inspected.status).toBe(0);
    expect(Number(inspected.stdout.trim().split(/\s+/)[0])).toBe(parent);
    expect(inspected.stdout.includes(dir)).toBe(false);
    expect(inspected.stdout.includes('LUMEN_KEYCHAIN=')).toBe(false);
    return request;
  }
  try {
    const first = await challenge('guardian', process.pid);
    expect(first.pid).toBe(child.pid!);
    expect(snapshot(home)).toEqual(before);
    if (mode === 'timeout') {
      expect(await done).toBe(1);
      expect(snapshot(home)).toEqual(before);
      return;
    }
    answer(first);
    const service = await challenge('service', first.pid);
    expect(snapshot(home)).toEqual(before);
    if (!['allow', 'worker denial', 'abort upload', 'transfer loss'].includes(mode)) {
      if (mode === 'duplicate') {
        const profile = { home: dir, data: home, tmp: dir, port: 4819, keychain: false };
        child.stdin.write('{"pid":1,' + JSON.stringify({ ...service, profile }).slice(1) + '\n');
      }
      else if (mode === 'cancel') child.stdin.end();
      else if (mode === 'crash') process.kill(service.pid, 'SIGKILL');
      else if (mode === 'replay') answer(first);
      else {
        const profile = { home: dir, data: home, tmp: dir, port: mode === 'reserved' ? 4747 : 4819, keychain: false };
        answer({ ...service, pid: mode === 'pid' ? first.pid : service.pid, profile,
          kind: mode === 'role' ? 'guardian' : service.kind, nonce: mode === 'nonce' ? first.nonce : service.nonce });
      }
      expect(await done).not.toBe(0);
      expect(snapshot(home)).toEqual(before);
      expect(() => process.kill(service.pid, 0)).toThrow();
      return;
    }
    const port = await new Promise<number>((resolve, reject) => {
      const probe = createServer().once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address();
        if (!address || typeof address === 'string') throw new Error('No test port');
        probe.close(() => resolve(address.port));
      });
    });
    answer({ ...service, profile: { home: dir, data: home, tmp: dir, port, keychain: false } });
    const notePath = join(home, 'lumen.pid');
    for (let left = 600; !existsSync(notePath) && left && child.exitCode === null; left--) await Bun.sleep(50);
    const note = JSON.parse(readFileSync(notePath, 'utf8')) as Note;
    expect(note.pid).toBe(service.pid);
    expect(note.port).toBe(port);
    const token = readFileSync(join(home, 'session-token'), 'utf8').trim();
    const address = 'http://127.0.0.1:' + port;
    expect((await ask(address, '/api/meta', token)).status).toBe(200);
    const pdf = Buffer.from(pdfFile({ pages: [pdfLine('Paper boats')] }));
    const payload = mode === 'transfer loss' ? Buffer.concat([pdf, Buffer.alloc(2097152, 32)]) : pdf;
    const body = JSON.stringify({ name: 'paper.pdf', locale: 'en', data: payload.toString('base64') });
    const abort = new AbortController();
    const upload = fetch(address + '/api/chat-files', { signal: abort.signal, redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-lumen-token': token }, method: 'POST', body })
      .then(reply => reply.ok, () => false);
    const worker = await challenge('document', service.pid);
    if (mode === 'abort upload') {
      abort.abort();
      expect(await upload).toBe(false);
      await Bun.sleep(150);
      expect(() => process.kill(worker.pid, 0)).not.toThrow();
      answer(worker);
      for (let left = 100; left; left--) {
        try { process.kill(worker.pid, 0); } catch { break; }
        await Bun.sleep(25);
      }
      expect(() => process.kill(worker.pid, 0)).toThrow();
      expect((await ask(address, '/api/chat', token)).status).toBe(200);
      child.stdin.end();
      expect(await done).toBe(0);
    } else if (mode === 'transfer loss') {
      process.kill(worker.pid, 'SIGSTOP');
      answer(worker);
      await Bun.sleep(50);
      process.kill(service.pid, 'SIGKILL');
      expect(await upload).toBe(false);
      expect(await done).toBe(1);
      for (let left = 100; left; left--) {
        try { process.kill(worker.pid, 0); } catch { break; }
        await Bun.sleep(25);
      }
    } else if (mode === 'allow') {
      answer(worker);
      expect(await upload).toBe(true);
      child.stdin.end();
      expect(await done).toBe(0);
      expect(existsSync(notePath)).toBe(false);
    } else {
      child.stdin.end();
      expect(await upload).toBe(false);
      await done;
    }
    for (const id of [worker.pid, service.pid]) expect(() => process.kill(id, 0)).toThrow();
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    await done;
    rmSync(empty, { recursive: true, force: true });
  }
}

for (const mode of ['allow', 'worker denial', 'abort upload', 'transfer loss', 'duplicate', 'cancel', 'timeout', 'pid', 'role', 'nonce', 'reserved', 'replay', 'crash']) {
  test('verified service handoff: ' + mode, () => fixture(dir => verifiedSession(dir, mode)), 60000);
}

test('worker without a request cannot unlock or open a profile', () => fixture(async dir => {
  const before = snapshot(join(dir, 'data'));
  const worker = spawn(program, ['verified-worker'], {
    cwd: '/', env: { HOME: dir, TMPDIR: dir, LUMEN_OFFLINE: '1', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const done = new Promise<number | null>((resolve, reject) => {
    worker.once('error', reject);
    worker.once('close', resolve);
  });
  worker.stdin.end();
  expect(await done).toBe(1);
  expect(snapshot(join(dir, 'data'))).toEqual(before);
}), 30000);

test('a checked worker that never reads is killed during transfer', async () => {
  const child = Bun.spawn(['/bin/sleep', '12'], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore', env: {} });
  const start = Date.now();
  try {
    await transferToWorker(child, Promise.resolve(), Buffer.alloc(4194304), 300).catch(() => {});
    await child.exited;
    expect(child.signalCode).toBe('SIGKILL');
    expect(Date.now() - start).toBeLessThan(8000);
  } finally { child.kill('SIGKILL'); await child.exited; }
}, 15000);

test('a worker refuses incomplete document bytes even when the partial text is valid', () => fixture(async dir => {
  const worker = spawn(program, ['verified-worker'], {
    cwd: '/', env: { HOME: dir, TMPDIR: dir, LUMEN_OFFLINE: '1', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  let output = 0;
  worker.stdout.on('data', chunk => { output += chunk.length; });
  const done = new Promise<number | null>((resolve, reject) => {
    worker.once('error', reject);
    worker.once('close', resolve);
  });
  worker.stdin.end(JSON.stringify(['text/html', '5000', '1073741824', String(process.pid), 30]) + '\n<p>short</p>');
  expect(await done).toBe(1);
  expect(output).toBe(0);
}), 30000);

test('cancel during approval reaps the waiting worker without writing any input', async () => {
  const child = Bun.spawn(['/bin/cat'], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore', env: {} });
  const cancel = new AbortController();
  let writes = 0;
  let approve!: () => void;
  const approval = new Promise<void>(resolve => { approve = resolve; });
  const sink = {
    get signalCode() { return child.signalCode; },
    get exitCode() { return child.exitCode; },
    exited: child.exited,
    kill: child.kill.bind(child),
    stdin: {
      write() { writes++; return 0; },
      end() { return 0; },
    },
  };
  try {
    const transfer = transferToWorker(sink, approval, Buffer.from('synthetic document'), 3000, cancel.signal);
    cancel.abort();
    expect(() => process.kill(child.pid, 0)).not.toThrow();
    approve();
    await expect(transfer).rejects.toThrow();
    expect(writes).toBe(0);
    expect(child.signalCode).toBe('SIGKILL');
    expect(() => process.kill(child.pid, 0)).toThrow();
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await child.exited;
  }
}, 10000);

test('the compiled worker expires on an incomplete header while the pipe stays open', () => fixture(async dir => {
  const child = Bun.spawn([program, 'verified-worker'], {
    cwd: '/', env: { HOME: dir, TMPDIR: dir, LUMEN_OFFLINE: '1', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    stdin: 'pipe', stdout: 'pipe', stderr: 'ignore',
  });
  const start = Date.now();
  let rescued = false;
  const rescue = setTimeout(() => { rescued = true; child.kill('SIGKILL'); }, 35000);
  try {
    await child.stdin.write('[');
    await child.stdin.flush();
    await child.exited;
    expect(rescued).toBe(false);
    expect(child.signalCode).toBe('SIGKILL');
    expect(Date.now() - start).toBeGreaterThanOrEqual(19000);
    expect(await new Response(child.stdout).text()).toBe('');
  } finally {
    clearTimeout(rescue);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await child.exited;
  }
}), 45000);
