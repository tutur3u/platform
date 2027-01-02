// On the hosted builder only. A move to a new Mac copies the app's whole folder,
// so data from a Mac with Apple silicon can end up on one with Intel. The public
// 0.7.0 source writes made-up data here, with the same database format, and the
// app's own start code opens a copy of it with the exact Intel service.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import {
  addProject,
  addRecord,
  answersFromIt,
  call,
  hasRecord,
  keyPlace,
  readKey,
  saveKey,
} from '../../../desktop-nightly/lumen-use.mjs';
import { hash, pin } from './approval.mjs';

assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.arch, 'x64');
// The prepared app, whose start code fits the Intel service.
const app = process.cwd();
const program = join(app, 'engine/lumen');
assert.equal(hash(readFileSync(program)), pin.engineHash);
// The older source runs with the Bun that built the service.
const runtime = process.env.INTEL_BUN;
assert.equal(
  hash(readFileSync(runtime)),
  'c35307c7d45d65c5a385a58c4a6cb0bb9499e4e626abdee207c177a77ba666ab'
);
const older = join(process.env.GITHUB_WORKSPACE, 'legacy/apps/lumen/app');
const { startEngine } = await import(
  pathToFileURL(join(app, 'src/main/lumen/engine.ts')).href
);
const key = 'sk-made-up-' + randomUUID();
const root = mkdtempSync('/private/tmp/moved.');
const old = join(root, 'old/Lumen');
const oldData = join(old, 'data');
mkdirSync(oldData, { recursive: true, mode: 0o700 });

// Written into the database directly, since the stand-in model speaks English.
const VIETNAMESE = {
  id: '00000000-0000-4000-8000-000000000001',
  title: 'Kho gạo ở Đà Nẵng',
  question: 'Còn bao nhiêu ký gạo trong kho?',
  answer: 'Còn 12 ký gạo. Tuần tới nhớ đặt thêm nhé!',
};
const service = `import { openApp } from './src/app';
  import { processStartedAt, removeInstance, writeInstance } from './src/cli-instance';
  import { startServer } from './src/server/server';
  import { newSessionToken, saveSessionToken } from './src/server/token';
  const home = process.env.LUMEN_HOME;
  const app = openApp(home);
  app.db.query('PRAGMA wal_checkpoint(FULL)').get();
  if (process.env.CHAT) {
    const { id, title, question, answer } = JSON.parse(process.env.CHAT);
    app.db.query('INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, ?, ?, 1, 1)')
      .run(id, title, JSON.stringify({ kind: 'all' }));
    app.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, ?, ?, '[]', 'sample', 'sample', 1)")
      .run(id, id, question, answer);
  }
  const token = newSessionToken();
  const server = startServer({ port: 0, token, routes: app.routes, assets: {}, logger: app.logger });
  saveSessionToken(home, token);
  const note = { pid: process.pid, port: server.port, open: false, startedAt: processStartedAt(process.pid) };
  writeInstance(home, note);
  process.on('SIGTERM', () => {
    server.stop(true);
    app.close();
    removeInstance(home, note);
    process.exit(0);
  });`;

/** Uses the older Lumen once, and ends it with this signal. */
async function useOlder(signal, use, written) {
  const child = spawn(runtime, ['-e', service], {
    cwd: older,
    env: {
      HOME: old,
      TMPDIR: root,
      LUMEN_HOME: oldData,
      LUMEN_KEYCHAIN: 'off',
      ...(written && { CHAT: JSON.stringify(written) }),
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      BUN_CONFIG_NO_INSTALL: '1',
    },
    stdio: 'ignore',
  });
  const closed = once(child, 'close');
  try {
    let note;
    for (let tries = 0; note?.pid !== child.pid; tries += 1) {
      assert(tries < 240 && child.exitCode === null, '0.7.0 did not start');
      await sleep(250);
      try {
        note = JSON.parse(readFileSync(join(oldData, 'lumen.pid'), 'utf8'));
      } catch {
        // Not written yet.
      }
    }
    const secret = readFileSync(join(oldData, 'session-token'), 'utf8').trim();
    await use({ origin: 'http://127.0.0.1:' + note.port, secret });
    child.kill(signal);
    const ending = signal === 'SIGTERM' ? [0, null] : [null, signal];
    assert.deepEqual(await closed, ending);
  } finally {
    child.kill('SIGKILL');
  }
}

function copyTo(name) {
  const folder = join(root, name, 'Lumen');
  execFileSync('/usr/bin/ditto', [old, folder]);
  // On the new Mac this number can belong to any other program.
  const path = join(folder, 'data/lumen.pid');
  const note = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify({ ...note, pid: process.pid }));
  return folder;
}

async function openHere(folder, use) {
  const engine = await startEngine({
    folder,
    program,
    offline: false,
    keychain: false,
    contract: { version: '0.7.3', format: 23 },
  });
  try {
    await use(await engine.ready);
  } finally {
    await engine.stop();
    await engine.gone;
  }
}

try {
  let project, projectList, list, chat;
  await useOlder('SIGTERM', async (session) => {
    ({ project } = await addProject(session));
    assert(project, 'No second project');
    ({ list: projectList } = await addRecord(session, project));
    assert(projectList, 'No record in the second project');
    const file = await call(session, 'PUT', 'key-store', { store: 'file' });
    assert.equal(file.status, 200);
    assert.equal(await saveKey(session, key), '200');
  });
  // The last work before the copy is only in the log of the database.
  await useOlder(
    'SIGKILL',
    async (session) => {
      ({ list } = await addRecord(session));
      assert(list, 'No record in the first project');
      assert((await answersFromIt(session)).passed, 'No chat in 0.7.0');
      const { value: chats } = await call(session, 'GET', 'chat');
      assert.equal(chats.length, 2);
      chat = chats.find(({ id }) => id !== VIETNAMESE.id).id;
    },
    VIETNAMESE
  );
  assert(statSync(join(oldData, 'lumen.db-wal')).size > 0);
  // What the app keeps beside the data, and what Finder leaves in a folder.
  writeFileSync(join(old, 'kept-data'), '', { mode: 0o600 });
  writeFileSync(join(old, 'port'), '50321', { mode: 0o600 });
  writeFileSync(join(oldData, '.DS_Store'), '');

  // Without that log the last work is gone, so this check has to notice it.
  const short = copyTo('short');
  for (const end of ['-wal', '-shm'])
    rmSync(join(short, 'data/lumen.db' + end), { force: true });
  await openHere(short, async (session) => {
    assert(await hasRecord(session, projectList, project));
    assert.equal(await hasRecord(session, list), false);
  });

  const moved = copyTo('new');
  const isAllThere = async (session) => {
    assert(await hasRecord(session, list), 'The first project lost a record');
    assert(
      await hasRecord(session, projectList, project),
      'The second project lost a record'
    );
    const { value } = await call(session, 'GET', 'chat/' + chat);
    assert.equal(value?.turns?.length, 1, 'The chat is gone');
    assert(JSON.stringify(value.turns).includes('We have 12 kilos of rice.'));
    const other = await call(session, 'GET', 'chat/' + VIETNAMESE.id);
    const { thread, turns } = other.value;
    assert.equal(thread?.title, VIETNAMESE.title);
    assert.equal(turns?.length, 1);
    assert.equal(turns[0].question, VIETNAMESE.question);
    assert.equal(turns[0].answer, VIETNAMESE.answer);
    assert.equal(await keyPlace(session), 'file', 'The key is gone');
    assert.equal(await readKey(session), '200', 'The key cannot be read');
    const file = readFileSync(join(moved, 'data/secrets.json'), 'utf8');
    assert(Object.values(JSON.parse(file)).includes(key), 'Another key');
  };
  await openHere(moved, async (session) => {
    await isAllThere(session);
    assert((await answersFromIt(session)).passed, 'Chat reads no old record');
  });
  await openHere(moved, isAllThere);
  for (const folder of ['data', join('data/projects', project)])
    assert.equal(
      execFileSync(
        '/usr/bin/sqlite3',
        [
          '-readonly',
          join(moved, folder, 'lumen.db'),
          'PRAGMA integrity_check',
        ],
        { encoding: 'utf8' }
      ).trim(),
      'ok'
    );
  console.log('The Intel service opened and kept data moved from another Mac');
} finally {
  rmSync(root, { recursive: true, force: true });
}
