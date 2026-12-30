import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  serviceOrigin,
  serviceURL,
} from '../../../apps/lumen/app/test/service-endpoint.ts';

const [home, manifest, revision] = process.argv.slice(2);
const program = '/opt/tuturuuu-nightly/resources/lumen/lumen';
const data = join(home, 'data');
const note = join(data, 'lumen.pid');
const saved = join(home, 'expected.json');
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
mkdirSync(data, { recursive: true, mode: 0o700 });

// Check the installed native service independently of the window. No external
// installation, model provider, account or existing user profile participates.
async function exercise(create) {
  assert(!existsSync(note));
  const child = spawn(program, ['start', '--port', '0', '--no-open'], {
    cwd: '/',
    env: {
      HOME: home,
      TMPDIR: home,
      PATH: '/usr/bin:/bin',
      LUMEN_HOME: data,
      LUMEN_KEYCHAIN: 'off',
      LUMEN_OFFLINE: '1',
    },
    stdio: 'ignore',
  });
  const closed = once(child, 'close');
  try {
    const deadline = Date.now() + 45000;
    while (!existsSync(note)) {
      assert(
        child.exitCode === null &&
          child.signalCode === null &&
          Date.now() < deadline,
        'Installed service failed to start'
      );
      await delay(200);
    }
    const { pid, port, open } = read(note);
    assert.equal(pid, child.pid);
    assert.equal(realpathSync('/proc/' + pid + '/exe'), program);
    assert.equal(open, false);
    const origin = serviceOrigin(port);
    const token = readFileSync(join(data, 'session-token'), 'utf8').trim();
    assert(/^[\w-]{43}$/.test(token));
    const call = (path, headers, body) =>
      fetch(serviceURL(origin, path), {
        headers,
        method: body ? 'POST' : 'GET',
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
    assert.equal((await call('/api/meta')).status, 401);
    const auth = { 'x-lumen-token': token };
    const response = await call('/api/meta', auth);
    assert.equal(response.status, 200);
    const meta = await response.json();
    assert.equal(meta.desktopService, 1);
    assert.equal(meta.background, false);
    assert.equal(meta.dataDir, data);
    assert.equal(meta.format, 23);
    assert.deepEqual(meta.contract, read(manifest).contract);
    assert(meta.features.includes('offline'));
    if (create) {
      const made = await call(
        '/api/workspaces',
        { ...auth, 'content-type': 'application/json' },
        JSON.stringify({ name: 'Workshop', project: 'Garden' })
      );
      assert.equal(made.status, 200);
      const { id, workspaceId } = await made.json();
      assert(id && workspaceId);
      const title = 'Garden ' + crypto.randomUUID();
      const created = await call(
        '/api/collections/default-notes/records',
        { ...auth, 'x-lumen-project': id, 'content-type': 'application/json' },
        JSON.stringify({ data: { title } })
      );
      assert.equal(created.status, 200);
      const record = (await created.json()).id;
      assert(record);
      writeFileSync(saved, JSON.stringify({ id, workspaceId, record, title }), {
        flag: 'wx',
        mode: 0o600,
      });
    }
    const { id, workspaceId, record, title } = read(saved);
    const found = await call('/api/records/' + encodeURIComponent(record), {
      ...auth,
      'x-lumen-project': id,
    });
    assert.equal(found.status, 200);
    const noteRecord = await found.json();
    assert.equal(noteRecord.id, record);
    assert.equal(noteRecord.data.title, title);
    const list = await call('/api/workspaces', auth);
    assert.equal(list.status, 200);
    const workspace = (await list.json()).workspaces.find(
      (w) => w.id === workspaceId
    );
    assert.equal(workspace.name, 'Workshop');
    assert.equal(workspace.projects.find((p) => p.id === id)?.name, 'Garden');
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    assert.deepEqual(await closed, [0, null]);
    assert(!existsSync(note));
  }
}
await exercise(revision === '1');
await exercise(false);
console.log(
  'Installed native service reopened the saved project on revision',
  revision
);
