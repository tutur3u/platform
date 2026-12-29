import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  admitsNativeService,
  readMetadata,
} from '../../../desktop-input/apps/desktop/app/src/main/engine/contract.ts';

// Independent installed-service check. Use only the disposable package's
// LocalState. No installed Lumen, desktop account or external model is needed.
const [program, digest, folder, stage, receipt, hostType] =
  process.argv.slice(2);
const inheritedHost = process.env.HOST_TYPE !== undefined;
let step = 'platform';
let verified = false;
let errorCode = 'unknown';
process.on('uncaughtExceptionMonitor', (error) => {
  if (/^[A-Z0-9_]{1,40}$/.test(error.code)) errorCode = error.code;
});
process.once('exit', (code) => {
  const temporary = receipt + '.tmp';
  writeFileSync(
    temporary,
    JSON.stringify({ code, stage, step, verified, errorCode, inheritedHost }),
    { flag: 'wx' }
  );
  renameSync(temporary, receipt);
});
assert.equal(process.platform, 'win32');
// Package activation can start with a fresh environment. The invoking
// PowerShell checks the runner and passes its actual type with the probe.
step = 'runner';
assert.equal(hostType, 'github-hosted');
if (inheritedHost) assert.equal(process.env.HOST_TYPE, hostType);
step = 'engine-digest';
assert.equal(
  createHash('sha256').update(readFileSync(program)).digest('hex'),
  digest.toLowerCase()
);
step = 'profile';
const home = join(folder, 'data');
if (stage === 'create') mkdirSync(home, { recursive: true });
const data = realpathSync(home);
step = 'spawn';
const child = spawn(program, ['start', '--port', '0', '--no-open'], {
  cwd: folder,
  windowsHide: true,
  stdio: ['ignore', 'ignore', 'inherit'],
  env: {
    SYSTEMROOT: process.env.SYSTEMROOT,
    WINDIR: process.env.WINDIR,
    PATH: join(process.env.SYSTEMROOT, 'System32'),
    HOME: folder,
    USERPROFILE: folder,
    TEMP: folder,
    TMP: folder,
    APPDATA: folder,
    LOCALAPPDATA: folder,
    LUMEN_HOME: data,
    LUMEN_KEYCHAIN: 'off',
    LUMEN_OFFLINE: '1',
  },
});
const exited = once(child, 'exit');
try {
  await once(child, 'spawn');
  step = 'startup';
  let port;
  const deadline = Date.now() + 60000;
  do {
    await sleep(300);
    if (child.exitCode !== null) {
      errorCode = 'EXIT_' + child.exitCode;
      throw new Error('Installed engine exited');
    }
    try {
      const note = JSON.parse(readFileSync(join(data, 'lumen.pid'), 'utf8'));
      if (note.pid === child.pid && note.open === false) port = note.port;
    } catch {
      /* The engine publishes the note once its database is ready. */
    }
  } while (!port && Date.now() < deadline);
  assert(
    Number.isInteger(port) && port > 0 && port <= 65535,
    'No service port'
  );
  step = 'authentication';
  const origin = 'http://127.0.0.1:' + port + '/api/';
  const options = { redirect: 'error', signal: AbortSignal.timeout(30000) };
  assert.equal((await fetch(origin + 'meta', options)).status, 401);
  step = 'session';
  const token = readFileSync(join(data, 'session-token'), 'utf8').trim();
  async function request(path, body) {
    const response = await fetch(origin + path, {
      ...options,
      headers: { 'x-lumen-token': token, 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    });
    assert(response.ok, 'Local service refused ' + path);
    return response.text();
  }
  step = 'metadata';
  const meta = readMetadata(await request('meta'));
  assert(admitsNativeService(meta, true));
  step = 'data-directory';
  assert.equal(realpathSync(meta.dataDir), data);
  step = 'collection';
  const name = 'Windows installation check';
  if (stage === 'create')
    await request('collections', {
      name,
      fields: [{ key: 'title', label: 'Title', type: 'text' }],
    });
  step = 'collection-read';
  const rows = JSON.parse(await request('collections'));
  assert.equal(rows.filter((row) => row.name === name).length, 1);
  console.log(
    'Installed service: authenticated, offline, format 23, data verified',
    stage
  );
} finally {
  if (child.exitCode === null && child.pid) child.kill();
  await exited;
}
verified = true;
