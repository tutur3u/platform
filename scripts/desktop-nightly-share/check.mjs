// Usage: check.mjs APP [COMMIT], on a hosted Mac only.
// Shares made-up windows from a packaged app and looks at the picture that its
// page would send. With a commit, the app must be signed by our team and built
// from that commit. Without one it is an app that this Mac has packaged.
// A packaged app opens no inspector for its main process, so this uses it from
// outside: its pages through Chromium's remote debugging, its windows through
// macOS. Such a start has a data folder and a keychain entry of its own. The
// website is a stand-in on this Mac and the app reaches nothing else, so there is
// no account and no room, and everything in the pictures is made up.
// The log is public: it gets the names of the checks and numbers only.
import { execFileSync, spawn } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:https';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { noteIn } from '../desktop-nightly/chat-state.mjs';
import { assertFuses, TEAM } from '../desktop-nightly/signature.mjs';
import { watchScreen } from './watch.mjs';

const E = process.env;
if (
  E.GITHUB_ACTIONS !== 'true' ||
  E.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'darwin'
)
  throw new Error('Hosted Macs only');
const app = resolve(process.argv[2]);
const commit = process.argv[3];
/** The workflow has put the program `stage` here. */
const out = join(E.RUNNER_TEMP, 'signed-use');
/** Pictures and details. Those of a signed app leave this Mac only locked. */
const evidence = join(out, 'shown');
mkdirSync(evidence, { recursive: true });
const DEBUG_PORT = 9333;
const SITE_PORT = 9343;
const ROOM = '/meet/r/sample';
// So few bright points are in a black picture with at most some noise.
const DARK = 1_000;
const run = (command, ...args) =>
  execFileSync(command, args, { encoding: 'utf8', timeout: 30_000 });
const info = JSON.parse(
  run('plutil', '-convert', 'json', '-o', '-', join(app, 'Contents/Info.plist'))
);
let failures = 0;
const detail = (text) =>
  appendFileSync(join(evidence, 'detail.txt'), `${Date.now()} ${text}\n`);
const check = (name, isRight, numbers = '') => {
  if (!isRight) failures += 1;
  const line = `${isRight ? 'PASS' : 'FAIL'} ${name} ${numbers}`;
  console.log(line);
  detail(line);
};
const mac = (name) =>
  run('/usr/sbin/screencapture', '-x', join(evidence, `${name}-mac.png`));
async function until(what, ask, ms = 20_000) {
  let last = '';
  for (const end = Date.now() + ms; Date.now() < end; await pause(200)) {
    const value = await Promise.resolve()
      .then(ask)
      .catch((error) => {
        if (String(error) !== last) detail(error);
        last = String(error);
      });
    if (value) return value;
  }
  throw new Error(`Nothing came: ${what}`);
}

/** The website on this Mac. Its page shows what it shares, as it would send it. */
async function startSite() {
  const key = join(out, 'site-key.pem');
  const cert = join(out, 'site-cert.pem');
  execFileSync(
    '/usr/bin/openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1']
      .concat(['-subj', '/CN=tuturuuu.com'])
      .concat(['-keyout', key, '-out', cert]),
    { stdio: 'ignore' }
  );
  const site = createServer(
    { key: readFileSync(key), cert: readFileSync(cert) },
    (request, response) => {
      const { pathname } = new URL(request.url, 'https://tuturuuu.com');
      if (pathname.startsWith('/api/')) response.statusCode = 404;
      response.setHeader('content-type', 'text/html');
      response.end(pathname === ROOM ? CALL : '<title>Sample</title>');
    }
  );
  await new Promise((done) => site.listen(SITE_PORT, '127.0.0.1', done));
  const { publicKey } = new X509Certificate(readFileSync(cert));
  return createHash('sha256')
    .update(publicKey.export({ type: 'spki', format: 'der' }))
    .digest('base64');
}
const CALL = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Sample call</title>
<body style="background:#dde">
<button id="share" aria-label="Share screen">Share screen</button>
<div data-testid="participant-me-camera"></div>
<script>
const share = document.querySelector('#share');
let stream;
const over = () => {
  stream = undefined; share.ariaLabel = 'Share screen';
  document.querySelector('[data-testid="participant-me-screen"]')?.remove();
};
share.addEventListener('click', async () => {
  if (stream) { for (const track of stream.getTracks()) track.stop(); return over(); }
  const mine = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).catch(() => null);
  if (!mine) return;
  stream = mine; share.ariaLabel = 'Stop sharing';
  mine.getVideoTracks()[0].addEventListener('ended', () => stream === mine && over());
  const tile = document.body.appendChild(document.createElement('div'));
  tile.dataset.testid = 'participant-me-screen';
  const video = tile.appendChild(document.createElement('video'));
  Object.assign(video, { muted: true, autoplay: true, srcObject: new MediaStream(mine.getVideoTracks()) });
  video.style.width = '480px';
});
</script></body></html>`;

/** A sign-in that names nobody. Only the stand-in gets it. */
function signIn() {
  const part = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const expires = Math.floor(Date.now() / 1_000) + 86_400;
  const person = {
    sub: '00000000-0000-4000-8000-000000000001',
    session_id: '00000000-0000-4000-8000-000000000002',
    ...{ aal: 'aal1', exp: expires },
  };
  const access_token = `${part({ alg: 'none' })}.${part(person)}.made-up`;
  const all = { access_token, refresh_token: 'made-up', expires_at: expires };
  return {
    name: 'sb-sample-auth-token',
    value: `base64-${part(all)}`,
    ...{ domain: '.tuturuuu.com', path: '/', expires },
    ...{ secure: true, httpOnly: false, sameSite: 'Lax' },
  };
}

const sockets = new Map();
/** One command to one page. A page keeps its connection. */
async function tell(page, method, params = {}) {
  const address = page.webSocketDebuggerUrl;
  if (!sockets.has(address)) {
    const socket = new WebSocket(address);
    const waiting = new Map();
    socket.onmessage = ({ data }) => {
      const { id, error, result } = JSON.parse(data);
      waiting.get(id)?.(error, result);
    };
    socket.onclose = () => {
      sockets.delete(address);
      for (const answer of waiting.values()) answer({ message: 'It closed' });
    };
    const isOpen = new Promise((done, fail) => {
      socket.onopen = done;
      socket.onerror = () => fail(new Error('The page is not there'));
    });
    sockets.set(address, { socket, waiting, isOpen, last: 0 });
  }
  const one = sockets.get(address);
  await one.isOpen;
  return new Promise((done, fail) => {
    const id = (one.last += 1);
    const late = setTimeout(
      () => fail(new Error(`No answer: ${method}`)),
      20_000
    );
    one.waiting.set(id, (error, result) => {
      clearTimeout(late);
      one.waiting.delete(id);
      if (error) fail(new Error(error.message));
      else done(result);
    });
    one.socket.send(JSON.stringify({ id, method, params }));
  });
}
async function valueIn(page, expression) {
  const { result, exceptionDetails } = await tell(page, 'Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails)
    throw new Error(exceptionDetails.exception?.description ?? 'It failed');
  return result.value;
}
const pages = async () =>
  (
    await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()
  ).filter(({ webSocketDebuggerUrl }) => webSocketDebuggerUrl);
/** The app's own pages have no address of their own, so this asks for a part. */
async function pageWith(selector, start = 'data:') {
  for (const page of await pages()) {
    if (!page.url.startsWith(start)) continue;
    const isIt = `document.querySelector(${JSON.stringify(selector)}) !== null`;
    if (await valueIn(page, isIt).catch(() => false)) return page;
  }
  return null;
}
const PANEL = '[data-press=share]';
const TOOLBAR = '[data-act=change]';
const call = async () => {
  const page = await pageWith('#share', `https://tuturuuu.com${ROOM}`);
  if (!page) throw new Error('The call is not open');
  return page;
};
/** A press as from a mouse: the page takes it for one of the person. */
async function press(page, selector) {
  const at = await valueIn(
    page,
    `(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      node.scrollIntoView({ block: 'center' });
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    })()`
  );
  for (const type of ['mousePressed', 'mouseReleased'])
    await tell(page, 'Input.dispatchMouseEvent', {
      ...{ type, ...at, button: 'left', clickCount: 1 },
    }).catch((error) => {
      // The press may close the page before it can answer.
      if (type === 'mousePressed') throw error;
    });
}

let pid = 0;
/** The app's windows that macOS has on the screen. */
const shown = () =>
  run(join(out, 'stage'), 'shown', String(pid))
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [, height, title] = /^\d+ (\d+) (.*)$/.exec(line);
      return { height: Number(height), title };
    });
/**
 * Over the call the panel is a sheet of this height. It may show before its page
 * has a title, and macOS then keeps the name of the app for it.
 */
const SHEET_HEIGHT = 560;
const PANEL_TITLES = ['Share', 'Share something else'];
const panelIsOpen = () =>
  shown().some(
    ({ title, height }) =>
      PANEL_TITLES.includes(title) ||
      (height === SHEET_HEIGHT && title === info.CFBundleName)
  );
/** The small window over other apps has the same title, and is higher. */
const toolbarIsOpen = () =>
  shown().some(
    ({ title, height }) => title === 'You’re sharing' && height < 90
  );
async function openPanel(ask) {
  const pressed = Date.now();
  await ask();
  // The app gives the page of the panel twenty seconds to start.
  await until('the panel', panelIsOpen, 25_000);
  const opened = Date.now();
  return {
    page: await until('its page', () => pageWith(PANEL)),
    pressed,
    opened,
  };
}
const panelIsGone = () => until('the end of the panel', () => !panelIsOpen());
const seen = async () => valueIn(await call(), 'window.sentPicture.seen()');
const isShared = async () => (await seen()).isThere;
const picture = async (name) =>
  writeFileSync(
    join(evidence, `${name}.jpg`),
    await valueIn(await call(), 'window.sentPicture.picture()'),
    'base64'
  );
async function pressShare() {
  // The app asks for a source only in the window in front.
  run('/usr/bin/open', '-a', app);
  await pause(1_000);
  await press(await call(), '#share');
}
async function act(name) {
  run(join(out, 'stage'), 'point', '500', '1');
  await until('the toolbar', toolbarIsOpen);
  const page = await until('its page', () => pageWith(TOOLBAR));
  await until('its button', () =>
    valueIn(page, `!document.querySelector('[data-act=${name}]').hidden`)
  );
  await press(page, `[data-act=${name}]`);
}
async function take(page, kind, title) {
  const card = `[data-kind=${kind}] .card${title && `[title="${title}"]`}`;
  await until('the source', () =>
    valueIn(page, `document.querySelector('${card}') !== null`)
  );
  await press(page, card);
  await until('the choice', () =>
    valueIn(page, `!document.querySelector('${PANEL}').disabled`)
  );
  await press(page, PANEL);
  await panelIsGone();
}
const escape = async (page) => {
  await tell(page, 'Input.dispatchKeyEvent', {
    ...{ type: 'keyDown', key: 'Escape', code: 'Escape' },
    windowsVirtualKeyCode: 27,
  }).catch(() => undefined);
  await panelIsGone();
};
/** The teal window fills the picture, and the orange one is not in it. */
const isWindow = ({ teal, orange } = {}) => teal > DARK * 50 && orange < 100;
/** The orange window lies over the app on the screen. */
const isScreen = ({ teal, orange } = {}) => orange > DARK && teal < DARK * 50;
const showsWindow = async () => isWindow((await seen()).last);

/** The check has failed. This tells a late picture from one that never comes. */
async function describeMissing(kind, isIt) {
  const from = Date.now();
  await picture(`missing-${kind}`);
  mac(`missing-${kind}`);
  const came = await until('the picture', async () => isIt((await seen()).last))
    .then(() => `came ${Date.now() - from} ms after the check`)
    .catch(() => 'did not come within 20 seconds');
  console.log(`NOTE Switch to a ${kind}: the right picture ${came}`);
}

async function startApp(spki) {
  const program = spawn(
    join(app, 'Contents/MacOS', info.CFBundleExecutable),
    [
      `--user-data-dir=${join(out, 'person')}`,
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--host-resolver-rules=MAP tuturuuu.com:443 127.0.0.1:${SITE_PORT}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
      `--ignore-certificate-errors-spki-list=${spki}`,
      '--use-mock-keychain',
      '--lang=en-US',
    ],
    { stdio: 'ignore' }
  );
  started.push(program);
  pid = program.pid;
  const bar = await until(
    'the bar',
    () => pageWith('[data-app="user"]'),
    60_000
  );
  await press(bar, '[data-app="user"]');
  const site = await until('the website', async () =>
    (await pages()).find(({ url }) => url.startsWith('https://tuturuuu.com/'))
  );
  const { success } = await tell(site, 'Network.setCookie', signIn());
  check('the made-up sign-in is there', success);
  const [{ CFBundleURLSchemes: schemes }] = info.CFBundleURLTypes;
  await until(
    'the call',
    async () => {
      run('/usr/bin/open', '-a', app, `${schemes[0]}://open${ROOM}`);
      await pause(3_000);
      return call().catch(() => null);
    },
    60_000
  );
  await valueIn(await call(), `(${watchScreen})()`);
  check('the app shows the call', true);
}

/** What this run is about, and what it does not show. */
async function describe() {
  if (commit) {
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('No full commit');
    const rule = `=anchor apple generic and certificate leaf[subject.OU] = "${TEAM}"`;
    run('codesign', '--verify', '--deep', '--strict', '-R', rule, app);
    run('spctl', '--assess', '--type', 'execute', app);
    check('the app is signed by our team, and macOS accepts it', true);
    const archive = join(app, 'Contents/Resources/app.asar');
    const note = noteIn(readFileSync(archive, 'latin1'));
    check('the app was built from the commit', note.commit === commit);
  }
  const { CFBundleName: name, CFBundleShortVersionString: version } = info;
  const kind = commit ? `signed, from ${commit}` : 'packaged here, NOT signed';
  console.log(`NOTE the app: ${name} ${version}, ${kind}`);
  console.log('NOTE it was started with switches, not as from the Dock');
  console.log('NOTE the website was a stand-in on this Mac, not the real Meet');
  console.log('NOTE the picture was read in the page that sends it');
  await assertFuses(app);
  check('its main process can have no inspector', true);
}

async function trial() {
  await describe();
  await startApp(await startSite());
  mac('0-call');

  await escape((await openPanel(pressShare)).page);
  await pause(1_000);
  check('Cancel: nothing is shared', !(await isShared()));

  await take((await openPanel(pressShare)).page, 'window', 'Sample notes 1');
  await until('the window', showsWindow);
  check('Window: only this window is in the picture', true);
  await picture('1-window');

  const times = [];
  for (let at = 0; at < 6; at += 1) {
    const { page, pressed, opened } = await openPanel(() => act('change'));
    times.push(opened - pressed);
    await escape(page);
    await pause(700);
  }
  check('Switch and Escape, six times', await showsWindow(), `${times} ms`);

  for (const [kind, title] of [
    ['screen', ''],
    ['window', 'Sample notes 1'],
    ['screen', ''],
  ]) {
    await take((await openPanel(() => act('change'))).page, kind, title);
    await pause(3_000);
    const isIt = kind === 'window' ? isWindow : isScreen;
    const { last, heard } = await seen();
    check(
      `Switch to a ${kind}: its picture is there`,
      isIt(last),
      `teal ${last?.teal}, orange ${last?.orange}, heard of ${heard}`
    );
    if (!isIt(last)) await describeMissing(kind, isIt);
  }
  await picture('2-screen');

  const { page, pressed, opened } = await openPanel(() => act('change'));
  await pause(3_000);
  mac('3-panel');
  const closing = Date.now();
  await escape(page);
  await pause(3_000);
  const { frames, last } = await seen();
  const during = frames.filter(({ at }) => at > pressed && at < closing);
  const late = during.filter(
    ({ at, bright }) => bright > 0 && at > opened + 1_000
  );
  check(
    'Whole screen: only black goes out while the panel is open',
    during.some(({ bright }) => bright === 0) && late.length === 0,
    `pictures ${during.length}, late ones not black ${late.length}`
  );
  check('Whole screen: the picture is back after Escape', isScreen(last));

  await act('stop');
  await pause(3_000);
  check('Stop: nothing is shared', !(await isShared()));
  check('Stop: the toolbar is gone', !toolbarIsOpen());
  mac('4-stopped');
}

const started = [];
try {
  started.push(spawn(join(out, 'stage'), ['one'], { stdio: 'ignore' }));
  await pause(3_000);
  await trial();
} catch (error) {
  failures += 1;
  console.log('FAIL it stopped before the end; the reason is in the details');
  detail(error.stack);
  try {
    mac('stopped');
    detail(`on the screen: ${JSON.stringify(shown())}`);
    for (const page of await pages())
      detail(
        `${page.url.slice(0, 120)} ${await valueIn(page, 'document.body.innerText.slice(0, 300)').catch(String)}`
      );
  } catch (more) {
    detail(more);
  }
} finally {
  for (const one of started) one.kill('SIGKILL');
}
process.exit(failures ? 1 : 0);
