// On the hosted builder only. A new, synthetic database from the public 0.7.0
// schema is opened by the exact compiled service. No real profile is used.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { hash, pin } from './approval.mjs';

assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.arch, 'x64');
const old = join(process.env.GITHUB_WORKSPACE, 'legacy/apps/lumen/app');
const git = (...args) =>
  execFileSync('git', args, { cwd: old, encoding: 'utf8' }).trim();
assert.equal(
  git('rev-parse', 'HEAD'),
  '54a67ba251a3aee0284faae64f5b300ce6600dc8'
);
assert.equal(
  git('rev-parse', 'HEAD:apps/lumen/app'),
  '89a872a9263f5d98a94f202c2088ce18cfd0b637'
);
assert.equal(
  JSON.parse(readFileSync(join(old, 'package.json'))).version,
  '0.7.0'
);
const program = resolve('dist/service/lumen-darwin-x64');
assert.equal(hash(readFileSync(program)), pin.engineHash);
const dir = mkdtempSync('/private/tmp/older.');
const data = join(dir, 'data');
mkdirSync(data, { mode: 0o700 });
const env = {
  HOME: dir,
  TMPDIR: dir,
  LUMEN_HOME: data,
  LUMEN_OFFLINE: '1',
  LUMEN_KEYCHAIN: 'off',
  PATH: '/usr/bin:/bin',
  BUN_CONFIG_NO_INSTALL: '1',
};
const file = join(data, 'lumen.db');
const query = (sql) =>
  execFileSync('/usr/bin/sqlite3', ['-readonly', file, sql], {
    env,
    encoding: 'utf8',
  }).trim();
try {
  const runtime = process.env.INTEL_BUN;
  const seed = `import { openDatabase } from './src/db/database';
    const db = openDatabase(process.env.LUMEN_HOME + '/lumen.db');
    db.run("INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES ('00000000-0000-4000-8000-000000000001', 'Harbour', '{\\"kind\\":\\"all\\"}', 1, 1)");
    db.run("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',1,'When?','At noon.','[]','sample','sample',1)");
    db.run("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();`;
  execFileSync(runtime, ['-e', seed], { env, cwd: old, timeout: 30000 });
  assert.equal(query('PRAGMA user_version'), '23');
  const marker =
    "SELECT title FROM chat_threads WHERE id='00000000-0000-4000-8000-000000000001'";
  assert.equal(query(marker), 'Harbour');
  const child = spawn(
    program,
    ['desktop-guardian', '0', 'off', join(dir, 'service.log')],
    { env, cwd: '/', stdio: ['pipe', 'pipe', 'ignore'], timeout: 60000 }
  );
  const done = once(child, 'close');
  let pid = '';
  child.stdout.on('data', (chunk) => {
    pid += chunk;
  });
  try {
    const end = Date.now() + 30000;
    let note,
      active = false;
    while (child.exitCode === null && Date.now() < end) {
      try {
        note = JSON.parse(readFileSync(join(data, 'lumen.pid'), 'utf8'));
        active =
          Number(pid.trim()) === note.pid &&
          note.pid > 0 &&
          note.port > 0 &&
          note.open === false;
      } catch {}
      if (active) break;
      await sleep(250);
    }
    assert(active, 'The 0.7.0 database did not open');
    assert(Number.isInteger(note.port) && note.port <= 65535);
    const list = await fetch('http://127.0.0.1:' + note.port + '/api/chat', {
      headers: {
        'x-lumen-token': readFileSync(
          join(data, 'session-token'),
          'utf8'
        ).trim(),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(list.status, 200);
    const chats = await list.json();
    assert(
      chats.some(
        (chat) =>
          chat.id === '00000000-0000-4000-8000-000000000001' &&
          chat.title === 'Harbour'
      )
    );
  } finally {
    child.stdin.end();
    assert.deepEqual(await done, [0, null]);
  }
  assert.equal(query('PRAGMA integrity_check'), 'ok');
  assert.equal(query(marker), 'Harbour');
  console.log('The Intel service preserved the 0.7.0 record');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
