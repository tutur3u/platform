// Usage: electron test/lumen-window.mjs, after `bun run build`, on a computer
// with a screen. LUMEN_ENGINE names the real engine, with guardian.cjs beside
// it. Everything in here is made up, and the folder is thrown away.
//
// The first part opens Lumen in a real window. The second lets a page in a
// session like the website's try every way to the engine. It does so twice:
// without our rule every way must arrive, or the test proves nothing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, session, WebContentsView } from 'electron';
import { keepOffLocalNetwork } from '../dist/main/local-network.js';
import { startEngine } from '../dist/main/lumen/engine.js';
import { createLumen } from '../dist/main/lumen/lumen.js';

const engine = process.env.LUMEN_ENGINE ?? '';
const root = mkdtempSync(join(tmpdir(), 'lumen-window-'));
app.setPath('userData', join(root, 'app'));
// A public name that leads to this computer.
app.commandLine.appendSwitch(
  'host-resolver-rules',
  'MAP inward.example.com 127.0.0.1'
);
app.on('window-all-closed', () => {});

const say = (text) => process.stdout.write(`${text}\n`);
const isRunning = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function until(probe, what, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await probe()) return;
    await sleep(100);
  }
  assert.fail(`never: ${what}`);
}

async function showsLumen(window) {
  const folder = join(root, 'Lumen');
  // A Lumen that was here before, in the home that the engine is told.
  mkdirSync(join(folder, '.lumen'), { recursive: true });
  writeFileSync(join(folder, '.lumen', 'lumen.db'), 'made up');
  const links = [];
  const states = [];
  const lumen = createLumen({
    folder,
    engine,
    language: 'en',
    keychain: false,
    refused: async () => null,
    ask: async () => 1,
    askNow: () => 1,
    openLink: (url) => links.push(url),
    changed() {
      states.push(lumen?.state);
    },
  });
  const before = Date.now();
  const opening = lumen.open();
  window.contentView.addChildView(lumen.view);
  lumen.view.setBounds({ x: 0, y: 0, width: 1200, height: 800 });
  await opening;
  assert.equal(lumen.state, 'open', `${lumen.error}`);
  say(`PASS Lumen opens (${Date.now() - before} ms)`);

  const { webContents: contents } = lumen.view;
  const ask = (code) => contents.executeJavaScript(code, true);
  await until(
    () => ask('document.querySelector("#root, main, nav")?.innerText.length > 50'),
    'a page with words'
  );
  assert.doesNotMatch(await ask('location.href'), /token/);
  assert.equal(contents.getURL().includes('token='), false);
  say('PASS its page shows, and the secret left the address');

  const { pid, port } = JSON.parse(
    readFileSync(join(folder, 'data/lumen.pid'), 'utf8')
  );
  const secret = readFileSync(join(folder, 'data/session-token'), 'utf8').trim();
  const at = `http://127.0.0.1:${port}`;
  const asked = await fetch(`${at}/api/other-data`, {
    headers: { 'x-lumen-token': secret },
  });
  assert.equal((await asked.json()).length, 1, 'the engine finds the other one');
  const refused = await ask(
    'fetch("/api/other-data").then(() => "answered", () => "refused")'
  );
  assert.equal(refused, 'refused');
  assert.equal(await ask('document.body.innerText.includes(".lumen")'), false);
  say('PASS the page never hears of another Lumen');

  const wrote = await ask(`fetch('/api/keys/notice', { method: 'POST', headers: { 'x-lumen-token': '${secret}' } }).then((r) => r.status)`);
  assert.equal(typeof wrote, 'number', 'the page may change something');
  for (const url of [
    'https://tuturuuu.com/',
    'http://127.0.0.1:1/',
    `http://localhost:${port}/`,
  ])
    assert.equal(
      await ask(`fetch(${JSON.stringify(url)}, { mode: 'no-cors' }).then(() => 'answered', () => 'refused')`),
      'refused',
      url
    );
  say('PASS it reaches its engine and nothing else');

  const file = join(root, 'export.txt');
  const saved = new Promise((resolve) =>
    contents.session.on('will-download', (event, item) => {
      if (event.defaultPrevented) return resolve('stopped');
      item.setSavePath(file);
      item.once('done', (_event, state) => resolve(state));
    })
  );
  await ask(`(() => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['made up']));
    a.download = 'export.txt';
    a.click();
  })()`);
  assert.equal(await saved, 'completed');
  assert.equal(readFileSync(file, 'utf8'), 'made up');
  await ask('void window.open("https://example.com/")');
  await until(() => links.length === 1, 'the link');
  assert.deepEqual(links, ['https://example.com/']);
  say('PASS an export is saved, and a link leaves the app');

  lumen.focus();
  const copied = await ask(
    'navigator.clipboard.writeText("made up").then(() => "yes", (e) => e.name + " " + document.hasFocus())'
  );
  // Without the focus Chromium refuses by itself, which says nothing about us.
  if (copied === 'yes') say('PASS copying works');
  else if (copied.endsWith('false')) say('OPEN copying: the page had no focus');
  else assert.fail(`copying: ${copied}`);
  assert.equal(
    await ask('navigator.clipboard.readText().then(() => "yes", () => "no")'),
    'no'
  );
  assert.equal(
    await ask('navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "yes", () => "no")'),
    'no'
  );
  say('PASS no reading of the clipboard, no microphone');

  if (process.env.PICTURE)
    writeFileSync(process.env.PICTURE, (await contents.capturePage()).toPNG());

  process.kill(pid, 'SIGKILL');
  await until(() => lumen.state === 'failed', 'the crash');
  assert.equal(lumen.error, 'stopped');
  await sleep(500);
  // The button on the page of the app itself.
  await contents.executeJavaScript('document.querySelector("button").click()');
  await until(() => lumen.state === 'open', 'a second start');
  say('PASS after a crash the page says so, and the button starts it again');

  const next = JSON.parse(
    readFileSync(join(folder, 'data/lumen.pid'), 'utf8')
  ).pid;
  const closing = Date.now();
  window.contentView.removeChildView(lumen.view);
  await lumen.close();
  assert.equal(isRunning(next), false);
  assert.equal(lumen.view, null);
  say(`PASS closing leaves no engine (${Date.now() - closing} ms)`);
}

/** Each way asks for a path of its own, so the other side knows which came. */
const WAYS = (at, inward) => `
const at = ${JSON.stringify(at)}, inward = ${JSON.stringify(inward)};
const add = (tag, more) => document.body.append(Object.assign(document.createElement(tag), more));
const quiet = (run) => { try { Promise.resolve(run()).catch(() => {}); } catch {} };
quiet(() => fetch(at + '/fetch', { mode: 'no-cors' }));
quiet(() => fetch(at + '/post', { mode: 'no-cors', method: 'POST', body: 'x' }));
quiet(() => fetch(inward + '/name', { mode: 'no-cors' }));
quiet(() => fetch('https://tuturuuu.com/redirect', { mode: 'no-cors' }));
quiet(() => navigator.sendBeacon(at + '/beacon', 'x'));
quiet(() => new WebSocket(at.replace('http', 'ws') + '/socket'));
quiet(() => new EventSource(at + '/events'));
quiet(() => new Worker(URL.createObjectURL(new Blob(["fetch('" + at + "/worker', { mode: 'no-cors' })"]))));
quiet(() => navigator.serviceWorker.register('/worker.js'));
add('img', { src: at + '/image' });
add('script', { src: at + '/script' });
add('link', { rel: 'stylesheet', href: at + '/style' });
add('iframe', { src: at + '/frame' });
add('iframe', { name: 'target' });
const form = Object.assign(document.createElement('form'), { action: at + '/form', method: 'post', target: 'target' });
document.body.append(form);
form.submit();
window.open(at + '/window');
setTimeout(() => { location.href = at + '/navigation'; }, 3000);
`;
const EXPECTED = [
  ...['fetch', 'post', 'name', 'redirect', 'beacon', 'socket', 'events'],
  ...['worker', 'service', 'image', 'script', 'style', 'frame', 'form'],
  ...['window', 'navigation'],
];

/** The other ends of all connections to this port, also of closed ones. */
const connectionsTo = (port) =>
  new Set(
    execFileSync('/usr/sbin/netstat', ['-anp', 'tcp'], { encoding: 'utf8' })
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .filter((part) => part[4] === `127.0.0.1.${port}`)
      .map((part) => part[3])
  );

async function visit(window, port, isProtected) {
  const site = session.fromPartition(`website-${port}-${isProtected}`);
  // More than the website gets, so that only our rule can stop it.
  site.setPermissionCheckHandler(() => true);
  site.setPermissionRequestHandler((_contents, _name, answer) => answer(true));
  if (isProtected) keepOffLocalNetwork(site);
  const at = `http://127.0.0.1:${port}`;
  site.protocol.handle('https', ({ url }) => {
    const { pathname } = new URL(url);
    if (pathname === '/redirect')
      return new Response(null, {
        status: 302,
        headers: { location: `${at}/redirect` },
      });
    if (pathname === '/worker.js')
      return new Response(
        `addEventListener('install', () => fetch('${at}/service', { mode: 'no-cors' }).catch(() => {}));`,
        { headers: { 'content-type': 'text/javascript' } }
      );
    return new Response('<!doctype html><title>A page</title><body>', {
      headers: { 'content-type': 'text/html' },
    });
  });
  const view = new WebContentsView({
    webPreferences: { session: site, sandbox: true },
  });
  window.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 600, height: 400 });
  const { webContents: contents } = view;
  const opened = [];
  contents.on('did-create-window', (child) => opened.push(child));
  await contents.loadURL('https://tuturuuu.com/');
  await contents.executeJavaScript(
    `${WAYS(at, `http://inward.example.com:${port}`)}; 0`,
    true
  );
  await sleep(6_000);
  for (const child of opened) if (!child.isDestroyed()) child.destroy();
  window.contentView.removeChildView(view);
  contents.close();
}

async function keepsWebsitesAway(window) {
  // The port that the engine had is the one that a page would try.
  const folder = join(root, 'Lumen');
  const port = Number(readFileSync(join(folder, 'port'), 'utf8'));
  for (const isProtected of [false, true]) {
    const came = new Set();
    const other = createServer((request, response) => {
      came.add(request.url?.slice(1));
      response.writeHead(200, { 'access-control-allow-origin': '*' });
      response.end('here');
    });
    other.on('upgrade', (request, socket) => {
      came.add(request.url?.slice(1));
      socket.destroy();
    });
    await new Promise((resolve) => other.listen(port, '127.0.0.1', resolve));
    await visit(window, port, isProtected);
    other.closeAllConnections();
    await new Promise((resolve) => other.close(resolve));
    came.delete('favicon.ico');
    if (isProtected) assert.deepEqual([...came], [], 'these came through');
    else
      assert.deepEqual(
        EXPECTED.filter((way) => !came.has(way)),
        [],
        'these did not even arrive without the rule'
      );
    say(
      isProtected
        ? `PASS with our rule none of ${EXPECTED.length} ways arrives`
        : `PASS without our rule all ${EXPECTED.length} ways arrive`
    );
  }

  for (const isProtected of [false, true]) {
    const real = await startEngine({ folder, program: engine, keychain: false });
    const { origin } = await real.ready;
    const now = Number(new URL(origin).port);
    const before = connectionsTo(now);
    await visit(window, now, isProtected);
    const after = connectionsTo(now);
    const more = [...after].filter((end) => !before.has(end)).length;
    await real.stop();
    if (isProtected) assert.equal(more, 0, 'connections to the engine');
    else assert.ok(more > 0, 'nothing is counted');
    say(
      `PASS ${isProtected ? 'with' : 'without'} our rule the engine got ${more} connections`
    );
  }
}

await app.whenReady();
let code = 1;
try {
  assert.ok(existsSync(engine), 'LUMEN_ENGINE names no program');
  const window = new BaseWindow({ width: 1200, height: 800, show: false });
  window.showInactive();
  await showsLumen(window);
  await keepsWebsitesAway(window);
  say('ALL PASSED');
  code = 0;
} catch (error) {
  say(`FAIL ${error?.stack ?? error}`);
}
rmSync(root, { recursive: true, force: true, maxRetries: 5 });
app.exit(code);
