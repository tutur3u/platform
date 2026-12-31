// Usage: electron test/offline-window.mjs, after `bun run build`, on a computer
// with a screen. It shows in the real Chromium of Electron that nothing goes to
// our hosts while Offline mode is on. Everything is made up: each of our
// names leads to a listener in this file, and every other name leads nowhere.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, net, session, WebContentsView } from 'electron';
import { OAUTH_START_URL } from '../dist/main/config.js';
import * as gate from '../dist/main/offline/gate.js';

const root = mkdtempSync(join(tmpdir(), 'offline-window-'));
app.setPath('userData', join(root, 'app'));
app.enableSandbox();
app.on('window-all-closed', () => {});
gate.guardSessions(app);

const backend = new URL(OAUTH_START_URL).hostname;
/** The end of the words with which a server agrees to a WebSocket. */
const AGREED = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
let count = 0;
const open = new Set();
const server = createServer((socket) => {
  count += 1;
  open.add(socket);
  socket.on('error', () => {});
  socket.on('close', () => open.delete(socket));
  socket.on('data', (data) => {
    const said = data.toString('latin1');
    const key = /^sec-websocket-key: (.+)\r$/im.exec(said)?.[1];
    if (key) {
      const sum = createHash('sha1').update(`${key}${AGREED}`);
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n' +
          `Connection: Upgrade\r\nSec-WebSocket-Accept: ${sum.digest('base64')}\r\n\r\n`
      );
    } else if (said.startsWith('GET /slow')) return;
    else socket.end('HTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\nx');
  });
});
// The switch has to be there before Chromium starts, so the port is fixed.
const PORT = 49_871;
server.listen(PORT, '127.0.0.1');
app.commandLine.appendSwitch(
  'host-resolver-rules',
  [
    ...['tuturuuu.com', '*.tuturuuu.com', backend].map(
      (name) => `MAP ${name} 127.0.0.1:${PORT}`
    ),
    'MAP * ~NOTFOUND',
  ].join(',')
);
app.commandLine.appendSwitch('no-proxy-server');

const stop = setTimeout(() => {
  console.log('RED too slow');
  app.exit(1);
}, 120_000);
let red = 0;
async function check(name, run) {
  try {
    await run();
    console.log(`ok    ${name}`);
  } catch (error) {
    red += 1;
    console.log(`RED   ${name}: ${error.message}`);
  }
}

/** Each way of a page and of the main process, over http, https, ws and wss. */
async function tryAll(view, web) {
  const { webContents: page } = view;
  const blank = 'data:text/html,<title>x</title>';
  const reached = {};
  const tried = async (name, run) => {
    const before = count;
    await Promise.race([Promise.resolve(run()).catch(() => {}), sleep(1_500)]);
    await sleep(150);
    reached[name] = count - before;
  };
  const inPage = (code) => page.executeJavaScript(`${code}; 0`);
  for (const host of ['tuturuuu.com', 'meet.tuturuuu.com', backend])
    for (const safe of ['', 's']) {
      const url = `http${safe}://${host}/`;
      await page.loadURL(blank);
      await tried(`fetch ${url}`, () =>
        inPage(`fetch('${url}?f', { mode: 'no-cors' }).catch(() => {})`)
      );
      await tried(`image ${url}`, () => inPage(`new Image().src = '${url}?i'`));
      await tried(`socket ws${safe}://${host}/`, () =>
        inPage(`new WebSocket('ws${safe}://${host}/')`)
      );
      await tried(`page ${url}`, () => page.loadURL(url));
      await tried(`session.fetch ${url}`, () => web.fetch(`${url}?s`));
      await tried(`net.fetch ${url}`, () => net.fetch(`${url}?n`));
    }
  return reached;
}

async function all() {
  const web = session.fromPartition('offline-window');
  const view = new WebContentsView({
    webPreferences: { partition: 'offline-window', sandbox: true },
  });
  let off = {};
  await check('while it is off, each way connects', async () => {
    off = await tryAll(view, web);
    // Chromium may use a connection again, so not every line can have one.
    const without = Object.keys(off).filter((name) => off[name] === 0);
    console.log(`      no new connection for: ${without.join(', ') || 'none'}`);
    for (const way of ['fetch', 'image', 'socket', 'page', 'net.fetch'])
      assert.ok(
        Object.keys(off).some((name) => name.startsWith(way) && off[name] > 0),
        way
      );
  });

  await view.webContents.loadURL('data:text/html,<title>x</title>');
  await view.webContents.executeJavaScript(
    `new Promise((yes) => {
      window.live = new WebSocket('ws://tuturuuu.com/live');
      live.onopen = live.onerror = () => yes(live.readyState);
      setTimeout(yes, 3000, -1);
    })`
  );
  const slow = gate.gateFetch(web, 'http://tuturuuu.com/slow');
  slow.catch(() => {});
  await sleep(500);
  gate.set(true);
  await check('a request of the main process ends with the mode', () =>
    assert.rejects(slow, (error) => error.code === 'offline')
  );
  await sleep(500);
  // Only told, not judged: the app closes its web pages for this.
  const state = await view.webContents.executeJavaScript('live.readyState');
  console.log(`note  a WebSocket that was open has state ${state} (1 is open)`);

  await check('while it is on, nothing connects', async () => {
    count = 0;
    const on = await tryAll(view, web);
    const through = Object.keys(on).filter((name) => on[name] > 0);
    assert.deepEqual(through, []);
    assert.equal(count, 0);
  });
  await check('a session that is made now has the gate too', async () => {
    count = 0;
    const late = session.fromPartition('offline-window-late');
    await assert.rejects(late.fetch('http://tuturuuu.com/late'));
    assert.equal(count, 0);
  });
  await check('a closed page leaves no connection behind', async () => {
    view.webContents.close();
    await sleep(1_000);
    assert.equal(open.size, 0);
  });
  await check('off again, it connects again', async () => {
    gate.set(false);
    count = 0;
    await web.fetch('http://tuturuuu.com/again').catch(() => {});
    assert.ok(count > 0);
  });
  clearTimeout(stop);
  for (const socket of open) socket.destroy();
  server.close();
  rmSync(root, { recursive: true, force: true });
  console.log(red ? `RESULT RED ${red}` : 'RESULT GREEN');
  app.exit(red ? 1 : 0);
}
// Electron is ready only after this file has loaded, so nothing here waits.
app
  .whenReady()
  .then(all)
  .catch((error) => {
    console.log(`RED   ${error.stack}`);
    console.log('RESULT RED');
    app.exit(1);
  });
