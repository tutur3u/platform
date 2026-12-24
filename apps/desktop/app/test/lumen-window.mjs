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
import { ownPort, startEngine } from '../dist/main/lumen/engine.js';
import { createLumen } from '../dist/main/lumen/lumen.js';

const engine = process.env.LUMEN_ENGINE ?? '';
const root = mkdtempSync(join(tmpdir(), 'lumen-window-'));
app.setPath('userData', join(root, 'app'));
// A public name that leads to this computer, and one of our own. Our rule does
// not look up the second, so a server of this test can answer for it.
const OWN_NAME = 'meet.tuturuuu.com';
app.commandLine.appendSwitch(
  'host-resolver-rules',
  `MAP inward.example.com 127.0.0.1, MAP ${OWN_NAME} 127.0.0.1`
);
app.on('window-all-closed', () => {});

let open = 0;
const say = (text) => {
  if (text.startsWith('OPEN')) open += 1;
  process.stdout.write(`${text}\n`);
};
/** What a part opened, closed after it in any case. */
const opened = [];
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

/** Stands in for a model on this computer. It always says the same. */
async function aModel() {
  const heard = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (part) => {
      body += part;
    });
    request.on('end', () => {
      const send = (value) => response.end(JSON.stringify(value));
      if (request.url === '/api/tags')
        return send({
          models: [{ name: 'made-up:1b', size: 1_000, digest: 'a'.repeat(64) }],
        });
      if (request.url === '/api/version') return send({ version: '0.14.0' });
      if (request.url === '/api/ps') return send({ models: [] });
      // How a model is loaded: a request without a question.
      if (request.url === '/api/generate')
        return send({ model: 'made-up:1b', response: '', done: true });
      if (request.url === '/api/show')
        return send({
          capabilities: ['completion'],
          model_info: {
            'general.architecture': 'llama',
            'llama.context_length': 32_768,
          },
        });
      if (request.url !== '/api/chat') {
        response.writeHead(404);
        return send({ error: 'not here' });
      }
      heard.push(body);
      const message = {
        role: 'assistant',
        content: 'We have 12 kilos of rice.',
      };
      const last = { done: true, done_reason: 'stop', eval_count: 8 };
      if (JSON.parse(body).stream !== true) return send({ message, ...last });
      response.write(`${JSON.stringify({ message, done: false })}\n`);
      response.end(
        `${JSON.stringify({ message: { content: '' }, ...last })}\n`
      );
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { heard, port: server.address().port, close: () => server.close() };
}

/** Asks in Lumen's page about a made-up record, and reads the answer there. */
async function answers(contents, secret) {
  const model = await aModel();
  const call = (method, path, body) =>
    contents.executeJavaScript(
      `fetch('/api/${path}', {
        method: '${method}',
        headers: { 'x-lumen-token': '${secret}', 'content-type': 'application/json' },
        body: ${body ? `JSON.stringify(${JSON.stringify(body)})` : 'undefined'},
      }).then(async (r) => {
        const said = await r.text();
        try { return JSON.parse(said); } catch { return { status: r.status, said }; }
      })`
    );
  const { id: list } = await call('POST', 'collections', {
    name: 'Stock',
    fields: [{ key: 'title', label: 'Title', type: 'text' }],
  });
  await call('POST', `collections/${list}/records`, {
    data: { title: 'Rice in stock: 12 kilos' },
  });
  await call('PUT', 'local-providers/ollama', {
    baseURL: `http://127.0.0.1:${model.port}/v1`,
  });
  const chosen = { provider: 'ollama', model: 'made-up:1b' };
  const { id } = await call('POST', 'chat', chosen);
  const { thread, studio } = await call('GET', `chat/${id}`);
  const sent = await call('POST', `chat/${id}/send`, {
    question: 'How much rice is in stock?',
    ...chosen,
    observed: {
      scope: thread.scope,
      ...(thread.linked !== undefined && { linked: thread.linked }),
      studio,
      latest: null,
    },
  });
  let answer = '';
  await until(async () => {
    const { turns } = await call('GET', `chat/${id}`);
    answer = JSON.stringify(turns?.at(-1) ?? '');
    return answer.includes('12 kilos of rice');
  }, 'an answer').catch(() =>
    assert.fail(
      `no answer: ${JSON.stringify(sent).slice(0, 600)} ${answer.slice(0, 600)}`
    )
  );
  assert.ok(
    model.heard.some((body) => body.includes('Rice in stock: 12 kilos')),
    'the model never saw the record'
  );
  await contents.executeJavaScript(`location.hash = '#/chat?thread=${id}'; 0`);
  await until(
    () =>
      contents.executeJavaScript(
        'document.body.innerText.includes("We have 12 kilos of rice.")'
      ),
    'the answer on the page'
  );
  model.close();
  say('PASS it answers a question from a made-up record');
}

/** The engine is on this computer, so its page goes on without the internet. */
async function goesOnOffline(contents) {
  const ask = (code) => contents.executeJavaScript(code, true);
  const signal = (offline) =>
    contents.debugger.sendCommand('Network.overrideNetworkState', {
      offline,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  const type = (where, text) =>
    ask(`(() => {
      const field = document.querySelector('${where}');
      if (!field) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '${text}');
      return field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  contents.debugger.attach();
  await signal(true);
  assert.equal(await ask('navigator.onLine'), false);
  await ask("location.hash = '#/tasks'; 0");
  const form = 'form:has(input[required])';
  await until(
    () => type(`${form} input[required]`, 'Buy rice'),
    'the tasks without the internet'
  );
  await ask(`document.querySelector('${form} [type=submit]').click()`);
  const shows = (where) =>
    until(
      () =>
        ask(
          `document.querySelector('${where}')?.innerText.includes('Buy rice')`
        ),
      `the task in ${where} without the internet`
    );
  await shows('#root');
  const search = `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', metaKey: true, bubbles: true })); 0`;
  await ask(search);
  await until(() => type('[role=dialog] input', 'rice'), 'the search');
  await shows('[role=dialog]');
  await ask(search);
  await signal(false);
  contents.debugger.detach();
  say('PASS its page opens, saves and finds when the internet is gone');
}

/** Lumen says so in this way when it thinks that its engine is gone. */
async function staysQuiet(contents) {
  await sleep(2_000);
  assert.deepEqual(
    await contents.executeJavaScript(
      '[...document.querySelectorAll("[role=alert]")].map((one) => one.innerText)'
    ),
    []
  );
}

/** As when the app was started with a switch. */
async function showsSamplesOnly(window) {
  const folder = join(root, 'Refused');
  const lumen = createLumen({
    folder,
    engine,
    language: 'en',
    keychain: false,
    refused: async () => 'arguments',
    ask: async () => 1,
    askNow: () => 1,
    openLink() {},
    changed() {},
  });
  opened.push(lumen);
  await lumen.open();
  assert.equal(lumen.error, 'refused');
  assert.equal(existsSync(folder), false, 'an engine was started');
  await sleep(500);
  await lumen.view.webContents.executeJavaScript(
    'document.querySelector("button").click()'
  );
  await until(() => lumen.state === 'open', 'the samples');
  window.contentView.addChildView(lumen.view);
  lumen.view.setBounds({ x: 0, y: 0, width: 1200, height: 800 });
  const { webContents: contents } = lumen.view;
  await until(
    () =>
      contents.executeJavaScript(
        'document.querySelector("#root, main, nav")?.innerText.length > 50'
      ),
    'a page with words'
  );
  await staysQuiet(contents);
  const home = join(folder, 'samples-only', 'data');
  const secret = readFileSync(join(home, 'session-token'), 'utf8').trim();
  const send = (path) =>
    contents.executeJavaScript(
      `fetch('/api/${path}', { method: 'POST', headers: { 'x-lumen-token': '${secret}', 'content-type': 'application/json' }, body: '{}' }).then((r) => r.status)`
    );
  for (const path of ['workspaces', 'collections', 'chat-files', 'data/raw'])
    assert.equal(await send(path), 404, path);
  assert.equal(await send('chat'), 200);
  window.contentView.removeChildView(lumen.view);
  await lumen.close();
  assert.equal(existsSync(join(folder, 'samples-only')), false);
  say('PASS after a refusal: samples only, no own file, and nothing stays');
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
  opened.push(lumen);
  const before = Date.now();
  const opening = lumen.open();
  // As in the app, whose window looks for it each time something changed.
  await until(() => lumen.view, 'a view');
  window.contentView.addChildView(lumen.view);
  lumen.view.setBounds({ x: 0, y: 0, width: 1200, height: 800 });
  await opening;
  assert.equal(lumen.state, 'open', `${lumen.error}`);
  say(`PASS Lumen opens (${Date.now() - before} ms)`);

  const { webContents: contents } = lumen.view;
  const ask = (code) => contents.executeJavaScript(code, true);
  await until(
    () =>
      ask('document.querySelector("#root, main, nav")?.innerText.length > 50'),
    'a page with words'
  );
  assert.doesNotMatch(await ask('location.href'), /token/);
  assert.equal(contents.getURL().includes('token='), false);
  say('PASS its page shows, and the secret left the address');

  const { pid, port } = JSON.parse(
    readFileSync(join(folder, 'data/lumen.pid'), 'utf8')
  );
  const secret = readFileSync(
    join(folder, 'data/session-token'),
    'utf8'
  ).trim();
  const at = `http://127.0.0.1:${port}`;
  const asked = await fetch(`${at}/api/other-data`, {
    headers: { 'x-lumen-token': secret },
  });
  assert.equal(
    (await asked.json()).length,
    1,
    'the engine finds the other one'
  );
  const refused = await ask(
    `fetch('/api/other-data', { headers: { 'x-lumen-token': '${secret}' } })
      .then((r) => r.json())
      .then((said) => ('length' in said ? 'a list' : 'no list'))`
  );
  assert.equal(refused, 'no list');
  assert.equal(await ask('document.body.innerText.includes(".lumen")'), false);
  say('PASS the page never hears of another Lumen');

  // Lumen's own dialog for a key, opened as a person does.
  const was = await ask('location.hash');
  await ask(
    `location.hash = '${was.split('?')[0] || '#/home'}?settingsTab=models&settingsPart=openai'; 0`
  );
  await until(
    () =>
      ask(`(() => {
        const add = [...document.querySelectorAll('button')].find((one) => one.innerText.trim() === 'Add key');
        if (!add || add.disabled) return false;
        add.click();
        return true;
      })()`),
    'the button for a key'
  );
  const field = '.keys-dialog form input[type=password]';
  await until(
    () => ask(`Boolean(document.querySelector('${field}'))`),
    'the field for a key'
  );
  const beside = (lang) =>
    ask(`(() => {
      const root = document.documentElement, was = root.lang;
      root.lang = '${lang}';
      const said = getComputedStyle(document.querySelector('${field}').form, '::after').content;
      root.lang = was;
      return said;
    })()`);
  assert.match(await beside('en'), /Other programs running/);
  assert.match(await beside('vi'), /Các chương trình khác/);
  await ask(`location.hash = ${JSON.stringify(was || '#/home')}; 0`);
  await until(
    () => ask(`!document.querySelector('${field}')`),
    'the dialog gone'
  );
  say('PASS where a key is typed, the page says who else may reach it');

  const wrote = await ask(
    `fetch('/api/keys/notice', { method: 'POST', headers: { 'x-lumen-token': '${secret}' } }).then((r) => r.status)`
  );
  assert.equal(typeof wrote, 'number', 'the page may change something');
  for (const url of [
    'https://tuturuuu.com/',
    'http://127.0.0.1:1/',
    `http://localhost:${port}/`,
  ])
    assert.equal(
      await ask(
        `fetch(${JSON.stringify(url)}, { mode: 'no-cors' }).then(() => 'answered', () => 'refused')`
      ),
      'refused',
      url
    );
  say('PASS it reaches its engine and nothing else');

  await staysQuiet(contents);

  // How Lumen reads a PDF: a worker made inside a frame that belongs to nobody.
  const hasFrame = await ask(
    `fetch('/assets/pdf-frame.html').then((r) => r.ok)`
  );
  const alive = `new Promise((resolve) => {
      const frame = document.createElement('iframe');
      const end = (said) => { frame.remove(); resolve(said); };
      setTimeout(end, 10000, 'silent');
      addEventListener('message', ({ source, data }) => {
        if (source !== frame.contentWindow) return;
        if (data === 'ready') frame.contentWindow.postMessage("postMessage('alive')", '*');
        else end(data);
      });
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.hidden = true;
      frame.src = '/assets/pdf-frame.html';
      document.body.append(frame);
    })`;
  if (hasFrame) assert.equal(await ask(alive), 'alive');
  say(
    hasFrame
      ? 'PASS the frame that reads a PDF works'
      : 'OPEN this engine has no frame that reads a PDF'
  );

  // What comes after it doesn't depend on it, so a fault waits for the end.
  let noAnswer = null;
  await answers(contents, secret).catch((error) => {
    noAnswer = error;
  });

  await goesOnOffline(contents);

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
    await ask(
      'navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "yes", () => "no")'
    ),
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
  if (noAnswer) throw noAnswer;
}

/** Each way asks for a path of its own, so the other side knows which came. */
const WAYS = (at, inward, redirects) => `
const at = ${JSON.stringify(at)};
const add = (tag, more) => document.body.append(Object.assign(document.createElement(tag), more));
const quiet = (run) => { try { Promise.resolve(run()).catch(() => {}); } catch {} };
quiet(() => fetch(at + '/fetch', { mode: 'no-cors' }));
quiet(() => fetch(at + '/post', { mode: 'no-cors', method: 'POST', body: 'x' }));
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
// Only as a page of its own may a secure page open these two.
window.open(${JSON.stringify(`${inward}/name`)});
window.open(${JSON.stringify(redirects)});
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

/** Each visit has a session of its own. */
let visits = 0;
async function visit(window, port, isProtected, ways = WAYS) {
  visits += 1;
  const site = session.fromPartition(`website-${visits}`);
  // More than the website gets, so that only our rule can stop it.
  site.setPermissionCheckHandler(() => true);
  site.setPermissionRequestHandler((_contents, _name, answer) => answer(true));
  if (isProtected) keepOffLocalNetwork(site);
  const at = `http://127.0.0.1:${port}`;
  site.protocol.handle('https', ({ url }) => {
    const { pathname } = new URL(url);
    if (pathname === '/worker.js')
      return new Response(
        `addEventListener('install', () => fetch('${at}/service', { mode: 'no-cors' }).catch(() => {}));`,
        { headers: { 'content-type': 'text/javascript' } }
      );
    return new Response('<!doctype html><title>A page</title><body>', {
      headers: { 'content-type': 'text/html' },
    });
  });
  let redirected = 0;
  const elsewhere = createServer((_request, response) => {
    redirected += 1;
    response.writeHead(302, { location: `${at}/redirect` }).end();
  });
  await new Promise((resolve) => elsewhere.listen(0, '127.0.0.1', resolve));
  const view = new WebContentsView({
    webPreferences: { session: site, sandbox: true },
  });
  window.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 600, height: 400 });
  const { webContents: contents } = view;
  const windows = [];
  contents.on('did-create-window', (child) => windows.push(child));
  await contents.loadURL('https://tuturuuu.com/');
  await contents.executeJavaScript(
    `${ways(at, `http://inward.example.com:${port}`, `http://${OWN_NAME}:${elsewhere.address().port}/`)}; 0`,
    true
  );
  await sleep(6_000);
  for (const child of windows) if (!child.isDestroyed()) child.destroy();
  window.contentView.removeChildView(view);
  contents.close();
  elsewhere.closeAllConnections();
  elsewhere.close();
  return redirected;
}

async function keepsWebsitesAway(window) {
  // The port that the engine had is the one that a page would try.
  const folder = join(root, 'Lumen');
  mkdirSync(folder, { recursive: true });
  const port = await ownPort(folder);
  // All of it runs, so that one look at the log shows everything.
  const wrong = [];
  const judge = (isRight, name) => {
    say(`${isRight ? 'PASS' : 'WRONG'} ${name}`);
    if (!isRight) wrong.push(name);
  };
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
    const redirected = await visit(window, port, isProtected);
    other.closeAllConnections();
    await new Promise((resolve) => other.close(resolve));
    came.delete('favicon.ico');
    const missing = EXPECTED.filter((way) => !came.has(way));
    if (isProtected)
      judge(
        came.size === 0,
        `with our rule none of ${EXPECTED.length} ways arrives; these did: ${[...came].join(' ') || 'none'}`
      );
    else
      judge(
        missing.length === 0,
        `without our rule all ${EXPECTED.length} ways arrive; missing: ${missing.join(' ') || 'none'}`
      );
    // Otherwise the redirect was not tried.
    judge(redirected > 0, 'the page got as far as the server that redirects');
  }

  // An empty connection made ahead, without any request. Only reported.
  let empty = 0;
  const other = createServer().on('connection', () => {
    empty += 1;
  });
  await new Promise((resolve) => other.listen(port, '127.0.0.1', resolve));
  await visit(
    window,
    port,
    true,
    (at) =>
      `document.head.append(Object.assign(document.createElement('link'), { rel: 'preconnect', href: ${JSON.stringify(at)} }))`
  );
  other.closeAllConnections();
  await new Promise((resolve) => other.close(resolve));
  say(`NOTE connections made ahead by a page, without a request: ${empty}`);

  for (const isProtected of [false, true]) {
    const real = await startEngine({
      folder,
      program: engine,
      keychain: false,
    });
    const { origin } = await real.ready;
    const now = Number(new URL(origin).port);
    const before = connectionsTo(now);
    await visit(window, now, isProtected);
    const after = connectionsTo(now);
    const more = [...after].filter((end) => !before.has(end)).length;
    await real.stop();
    judge(
      isProtected ? more === 0 : more > 0,
      `${isProtected ? 'with' : 'without'} our rule the engine got ${more} connections`
    );
  }
  assert.deepEqual(wrong, []);
}

async function all() {
  let failed = 0;
  // Each part starts anew, so a fault in one does not hide the others.
  for (const part of [showsLumen, showsSamplesOnly, keepsWebsitesAway]) {
    const window = new BaseWindow({ width: 1200, height: 800, show: false });
    window.showInactive();
    try {
      assert.ok(existsSync(engine), 'LUMEN_ENGINE names no program');
      await part(window);
    } catch (error) {
      failed += 1;
      say(`FAIL ${part.name}: ${error?.stack ?? error}`);
    }
    for (const lumen of opened.splice(0)) await lumen.close();
    window.destroy();
  }
  if (!failed) say(open ? `NO FAULT, ${open} not proved` : 'ALL PASSED');
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  app.exit(failed ? 1 : 0);
}

// Electron is ready only after this file has ended, so nothing may wait here.
say('waiting for Electron');
app.whenReady().then(all);
