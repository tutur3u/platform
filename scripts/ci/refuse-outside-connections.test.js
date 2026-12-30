const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const NAME = 'refuse-outside-connections.cjs';

function run(t, source) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'refuse-outside-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const guard = path.join(root, 'scripts/ci', NAME);
  fs.mkdirSync(path.dirname(guard), { recursive: true });
  fs.copyFileSync(path.join(__dirname, NAME), guard);
  const script = path.join(root, 'subject.mjs');
  fs.writeFileSync(script, source);
  const result = spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      PATH: process.env.PATH,
      NODE_OPTIONS: `--require=${JSON.stringify(guard)}`,
    },
  });
  const folder = path.join(root, '.turbo/outside-connections');
  const notes = fs.existsSync(folder)
    ? fs
        .readdirSync(folder)
        .flatMap((file) =>
          fs.readFileSync(path.join(folder, file), 'utf8').trim().split('\n')
        )
        .map((line) => JSON.parse(line))
    : [];
  return { ...result, notes, script: fs.realpathSync(script) };
}

// The .invalid names cannot exist, so a broken guard reaches nobody either:
// it would fail with ENOTFOUND instead of the guard's own code.
const CODES = `
const code = (run) => run.then(() => 'connected', (error) => (error.cause ?? error).code);
const event = (socket) => new Promise((resolve, reject) => {
  socket.once('error', reject);
  socket.once('connect', () => { socket.destroy(); resolve(); });
});`;

test('fetch, http, tls and net are refused and noted, also in a worker', (t) => {
  const { stdout, stderr, notes, script } = run(
    t,
    `import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
${CODES}
if (isMainThread) {
  const codes = [
    await code(fetch('https://fetch.invalid/rest/v1/x', { method: 'POST' })),
    await code(event(http.get('http://http.invalid/path'))),
    await code(event(tls.connect({ host: 'tls.invalid', port: 443 }))),
    await code(event(net.connect(5432, 'net.invalid'))),
    await code(event(net.connect({ host: '192.0.2.1', port: 9 }))),
  ];
  const worker = new Worker(fileURLToPath(import.meta.url));
  worker.once('message', (last) => console.log(JSON.stringify([...codes, last])));
} else parentPort.postMessage(await code(fetch('https://worker.invalid')));`
  );
  assert.deepEqual(
    JSON.parse(stdout || '[]'),
    Array(6).fill('ERR_OUTSIDE_CONNECTION'),
    stderr
  );
  assert.deepEqual(notes.map(({ host }) => host).sort(), [
    '192.0.2.1',
    'fetch.invalid',
    'http.invalid',
    'net.invalid',
    'tls.invalid',
    'worker.invalid',
  ]);
  for (const note of notes)
    assert.equal(fs.existsSync(note.test), true, script);
});

test('servers on this computer stay reachable by port, host and socket path', (t) => {
  const { stdout, stderr, notes } = run(
    t,
    `import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { once } from 'node:events';
${CODES}
const server = http.createServer((_, response) => response.end('hello'));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const { port } = server.address();
const file = path.join(import.meta.dirname, 's');
const local = net.createServer((socket) => socket.end());
local.listen(file);
await once(local, 'listening');
const results = [
  await (await fetch('http://127.0.0.1:' + port)).text(),
  await code(event(net.connect(port, '127.0.0.1'))),
  await code(event(net.connect({ host: '::ffff:127.0.0.1', port }))),
  await code(event(net.connect(file))),
  await code(event(net.connect({ path: file }))),
];
console.log(JSON.stringify(results));
server.closeAllConnections();
server.close();
local.close();`
  );
  assert.deepEqual(
    JSON.parse(stdout || '[]'),
    ['hello', 'connected', 'connected', 'connected', 'connected'],
    stderr
  );
  assert.deepEqual(notes, []);
});
