import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import test from 'node:test';
import {
  checkDevServer,
  parseArguments,
  selectScript,
} from './check-local-dev-server.mjs';

const freePort = () =>
  new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });

/** A stand-in for the dev server; `answer` is the body of its handler. */
async function check(answer, options = {}) {
  const lines = [];
  const source = `require('node:http').createServer((req, res) => {
    const foreign = req.headers.host === 'foreign.example';
    ${answer}
  }).listen(Number(process.env.PORT), '127.0.0.1');`;
  const result = checkDevServer({
    command: process.execPath,
    args: ['-e', source],
    cwd: process.cwd(),
    port: await freePort(),
    log: (line) => lines.push(line),
    ...options,
  });
  return { lines, result };
}

const HTML = "res.setHeader('content-type', 'text/html'); res.end('<html>');";
const REFUSE = 'if (foreign) { res.statusCode = 403; return res.end(); }';

test('passes for a page and a refused host, then stops the server', async () => {
  const { lines, result } = await check(
    `${REFUSE} if (req.url === '/') { res.statusCode = 307;
      res.setHeader('location', '/en'); return res.end(); } ${HTML}`
  );
  assert.equal((await result).kind, 'page');
  assert.match(lines.at(-1), /^Stopped process \d+; port \d+ is closed$/u);
});

test('reports a sign-in redirect as a page that did not load', async () => {
  const { result } = await check(
    `${REFUSE} res.statusCode = 307;
     res.setHeader('location', 'https://web.example/login'); res.end();`
  );
  assert.equal((await result).kind, 'sign-in');
});

test('fails and still stops when a foreign host is served', async () => {
  const { lines, result } = await check(HTML);
  await assert.rejects(result, /foreign\.example got 200, not refused/u);
  assert.match(lines.at(-1), /^Stopped process/u);
});

test('fails when the page answers 404', async () => {
  const { result } = await check('res.statusCode = 404; res.end();');
  await assert.rejects(result, /answered 404/u);
});

test('gives up on a server that never listens', async () => {
  const { lines, result } = await check('', {
    args: ['-e', 'setInterval(() => {}, 1000)'],
    timeLimitMs: 11_000,
  });
  await assert.rejects(result, /did not answer/u);
  assert.match(lines.at(-1), /^Stopped process/u);
});

test('reads the app, the port and a loopback-only dev script', () => {
  assert.deepEqual(parseArguments(['playground', '7999']), {
    app: 'playground',
    port: 7999,
    script: null,
    path: '/',
  });
  for (const args of [[], ['../x', '7999'], ['wiki', '80'], ['wiki', 'x']])
    assert.throws(() => parseArguments(args));
  const local = 'vp dev --host 127.0.0.1 --port 1';
  assert.equal(selectScript({ 'dev:cloudflare': local }), 'dev:cloudflare');
  assert.equal(
    selectScript({ 'dev:app': local, 'dev:cloudflare': local }),
    'dev:app'
  );
  assert.throws(() => selectScript({ 'dev:app': 'vp dev --host 0.0.0.0' }));
  assert.throws(() => selectScript({}));
});

test('apps swap Void for the local Worker runner only in vp dev', () => {
  const root = new URL('../apps/', import.meta.url);
  const adopted = [];
  for (const app of readdirSync(root)) {
    let config;
    try {
      config = readFileSync(new URL(`${app}/vite.config.mts`, root), 'utf8');
    } catch {
      continue;
    }
    if (!config.includes('startBridgeLocalWorkerPlugin(')) continue;
    adopted.push(app);
    assert.match(config, /\n\s+startBridgeDevServerPlugin\(\),/u, app);
    assert.match(config, /: \[voidPlugin\(\)\]\)/u, app);
    assert.match(config, /command === 'serve' && !isPreview/u, app);
  }
  for (const app of [
    'ai',
    'docs-app',
    'drive',
    'external',
    'git',
    'lettin',
    'marketing',
    'parley',
    'playground',
    'rewise',
    'sheets',
    'slides',
    'storefront',
    'tools',
    'whiteboards',
    'wiki',
  ])
    assert.ok(adopted.includes(app), app);
});
