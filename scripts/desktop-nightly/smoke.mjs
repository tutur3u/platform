// Usage: smoke.mjs APP REPLACEMENT NEW_FOLDER [APP_ARGUMENT...]
// Starts the app, checks that it shows the sign-in page and quits, and checks
// that its stored session survives a restart and an update. REPLACEMENT is
// moved over APP, as macOS does when it installs an update.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA_NAME, PRODUCT } from './app-info.mjs';

const [app, replacement, output] = process.argv
  .slice(2, 5)
  .map((path) => resolve(path));
if (!output) throw new Error('An app, its replacement and a folder are needed');
const extra = process.argv.slice(5);
const ORIGIN = 'https://tuturuuu.com';
const COOKIE = 'desktop_smoke';

async function within(seconds, what, probe) {
  const end = Date.now() + seconds * 1000;
  let last;
  do {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await sleep(250);
  } while (Date.now() < end);
  throw new Error(`Timed out: ${what}`, { cause: last });
}

/** The inspector of the running app, which listens on this Mac only. */
async function start() {
  const child = spawn(
    join(app, 'Contents/MacOS', PRODUCT),
    ['--remote-debugging-port=0', ...extra],
    { stdio: ['ignore', 'inherit', 'pipe'] }
  );
  const exited = once(child, 'exit');
  exited.catch(() => {});
  let port;
  createInterface({ input: child.stderr }).on('line', (line) => {
    port ??= line.match(/ws:\/\/127\.0\.0\.1:(\d+)\//u)?.[1];
    console.log(`[app] ${line}`);
  });
  try {
    const target = await within(
      60,
      'the window opens a Tuturuuu page',
      async () => {
        const list = await fetch(`http://127.0.0.1:${port}/json/list`);
        return (await list.json()).find(
          ({ type, url }) => type === 'page' && url.startsWith(`${ORIGIN}/`)
        );
      }
    );
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await once(socket, 'open');
    const waiting = new Map();
    let last = 0;
    socket.addEventListener('message', ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      const done = waiting.get(id);
      if (typeof done === 'function') done(result ?? { error });
      waiting.delete(id);
    });
    const send = (method, params = {}) =>
      new Promise((done) => {
        waiting.set(++last, done);
        socket.send(JSON.stringify({ id: last, method, params }));
      });
    return { child, exited, send, socket };
  } catch (error) {
    child.kill('SIGKILL');
    throw error;
  }
}

async function session(name, work) {
  const { child, exited, send, socket } = await start();
  try {
    await work(send);
    socket.close();
    child.kill('SIGTERM');
    const result = await Promise.race([exited, sleep(20_000)]);
    if (result?.[0] !== 0) throw new Error(`The app did not quit: ${result}`);
    console.log(`PASS ${name}`);
  } finally {
    child.kill('SIGKILL');
  }
}

const storedValue = async (send) =>
  (await send('Network.getCookies', { urls: [ORIGIN] })).cookies?.find(
    (cookie) => cookie.name === COOKIE
  )?.value;

/** macOS checks a downloaded file on opening only if it carries this mark. */
async function assertQuarantined(send) {
  const folder = join(output, 'downloads');
  await mkdir(folder);
  // The page's own session. The Browser command would set the default one.
  const answer = await send('Page.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: folder,
  });
  if (answer.error) throw new Error(`No downloads: ${answer.error.message}`);
  await send('Runtime.evaluate', {
    expression: `Object.assign(document.createElement('a'), {
      download: 'smoke.txt',
      href: URL.createObjectURL(new Blob(['smoke'])),
    }).click()`,
    userGesture: true,
  });
  await within(20, 'a download carries the quarantine mark', () =>
    execFileSync(
      'xattr',
      ['-p', 'com.apple.quarantine', join(folder, 'smoke.txt')],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim()
  );
}

/** A call that listens for devices nearby makes macOS ask the person. */
async function assertListensToNobody(send) {
  const { result } = await send('Runtime.evaluate', {
    expression: `(async () => {
      const call = new RTCPeerConnection();
      call.createDataChannel('smoke');
      await call.setLocalDescription(await call.createOffer());
      await new Promise((done) => setTimeout(done, 2000));
      return call.localDescription.type;
    })()`,
    awaitPromise: true,
  });
  if (result?.value !== 'offer') throw new Error('No call could be made');
  const own = execFileSync('ps', ['-axo', 'pid=,args='], { encoding: 'utf8' })
    .split('\n')
    .filter((row) => row.includes(`/${PRODUCT}.app/Contents/`))
    .map((row) => row.trim().split(' ')[0]);
  if (own.length < 3) throw new Error('The processes of the app are missing');
  // It ends with 1 when it finds nothing, so only its list counts.
  const { stdout, error } = spawnSync(
    'lsof',
    ['-nP', '-a', '-iUDP:5353', '-p', own.join()],
    { encoding: 'utf8' }
  );
  if (error || stdout.trim())
    throw new Error(`The app listens for devices: ${error ?? stdout}`);
  console.log('PASS a call does not listen for devices nearby');
}

async function assertStored(send) {
  if ((await storedValue(send)) !== value)
    throw new Error('The stored session is gone');
}

/** The sign-in depends on both, so a new app name must not change them. */
async function assertDataPlaces() {
  execFileSync(
    'security',
    ['find-generic-password', '-s', `${DATA_NAME} Safe Storage`],
    { stdio: 'ignore' }
  );
  if (extra.length) return;
  const folder = join(homedir(), 'Library/Application Support');
  const found = (await readdir(folder)).filter((name) =>
    name.startsWith('Tuturuuu')
  );
  if (found.join() !== DATA_NAME)
    throw new Error(`Unexpected data folders: ${found.join(', ')}`);
}

const value = randomUUID();
await mkdir(output);
await session('shows the sign-in page and quits', async (send) => {
  try {
    await within(60, 'the sign-in page shows its email field', async () => {
      const { result } = await send('Runtime.evaluate', {
        expression: `/\\/login$/.test(location.pathname) &&
          document.querySelector('input[autocomplete="username"]')?.checkVisibility()`,
      });
      return result.value;
    });
  } finally {
    const { data } = await send('Page.captureScreenshot');
    if (data) await writeFile(join(output, 'sign-in.png'), data, 'base64');
  }
  await assertQuarantined(send);
  await assertListensToNobody(send);
  if (await storedValue(send)) throw new Error('This Mac has an old session');
  await send('Network.setCookie', {
    name: COOKIE,
    value,
    url: ORIGIN,
    secure: true,
    httpOnly: true,
    expires: Math.floor(Date.now() / 1000) + 86_400,
  });
  await assertStored(send);
});
await assertDataPlaces();
console.log('PASS the data keeps its folder and its keychain entry');
await session('keeps the session after a restart', assertStored);
await rm(app, { recursive: true });
await rename(replacement, app);
await session('keeps the session after an update', assertStored);
