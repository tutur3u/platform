// Usage: smoke.mjs APP REPLACEMENT NEW_FOLDER [APP_ARGUMENT...]
// Starts the app three times and checks that it opens no website by itself,
// that the sign-in page opens when asked for, and that the stored session
// survives a restart and an update. REPLACEMENT is moved over APP, as macOS
// does for an update. The planner has to stay closed each time, and Lumen may
// offer nothing but samples, without its engine running. The second and
// third start show that this test's argument alone is enough for that. Only the
// first start also names a folder for compiled code, which must not appear.
// A start with a switch has a data folder and a keychain entry of its own, so
// those of a person must not appear. The planner's check uses those.
// The data of older previews lies beside the app's own and must stay as it is,
// and the addresses where they look for updates must offer them nothing.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA_NAME, PRODUCT, SWITCHED_DATA_NAME } from './app-info.mjs';

const [app, replacement, output] = process.argv
  .slice(2, 5)
  .map((path) => resolve(path));
if (!output) throw new Error('An app, its replacement and a folder are needed');
const extra = process.argv.slice(5);
const ORIGIN = 'https://tuturuuu.com';
const MESSAGE_URL = 'tuturuuu-app://this-mac/message';
const COOKIE = 'desktop_smoke';
const compiled = join(output, 'compiled');
const download = `smoke-${randomUUID()}.txt`;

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

/** One page of the running app, over its inspector. */
async function attach({ webSocketDebuggerUrl }) {
  const socket = new WebSocket(webSocketDebuggerUrl);
  await once(socket, 'open');
  const waiting = new Map();
  let last = 0;
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const done = waiting.get(id);
    waiting.delete(id);
    if (typeof done === 'function') done(result ?? { error });
  });
  return (method, params = {}) =>
    new Promise((done) => {
      waiting.set(++last, done);
      socket.send(JSON.stringify({ id: last, method, params }));
    });
}

/**
 * The app listens on this Mac only, and it has shown its own first page. Such
 * variables of this test would close the planner before anyone looks at the
 * argument.
 */
async function start(variables) {
  const others = Object.entries(process.env).filter(
    ([name]) => !/^(NODE|ELECTRON|DYLD)_/iu.test(name)
  );
  const child = spawn(
    join(app, 'Contents/MacOS', PRODUCT),
    ['--remote-debugging-port=0', ...extra],
    {
      env: { ...Object.fromEntries(others), ...variables },
      stdio: ['ignore', 'inherit', 'pipe'],
    }
  );
  const exited = once(child, 'exit');
  exited.catch(() => {});
  let port;
  createInterface({ input: child.stderr }).on('line', (line) => {
    port ??= line.match(/ws:\/\/127\.0\.0\.1:(\d+)\//u)?.[1];
    console.log(`[app] ${line}`);
  });
  const pages = async () => {
    const list = await fetch(`http://127.0.0.1:${port}/json/list`);
    return (await list.json()).filter(({ type }) => type === 'page');
  };
  const open = async (what, address) =>
    attach(
      await within(60, what, async () =>
        (await pages()).find(({ url }) => url.startsWith(address))
      )
    );
  try {
    const own = await open('the app shows a page of its own', MESSAGE_URL);
    return { child, exited, open, own, pages };
  } catch (error) {
    child.kill('SIGKILL');
    throw error;
  }
}

async function session(name, work, variables = {}) {
  const { child, exited, open, own, pages } = await start(variables);
  try {
    await assertClosed(own);
    await sleep(3000);
    const sites = (await pages()).filter(({ url }) => /^(http|ws)/u.test(url));
    if (sites.length) throw new Error(`Opened by itself: ${sites[0].url}`);
    const bar = await open('the bar of apps', 'data:');
    await assertLumenClosed(bar, pages);
    await valueOf(bar, `document.querySelector('[data-app="user"]').click()`);
    await work(await open('the website opens when asked for', `${ORIGIN}/`));
    child.kill('SIGTERM');
    const result = await Promise.race([exited, sleep(20_000)]);
    if (result?.[0] !== 0) throw new Error(`The app did not quit: ${result}`);
    console.log(`PASS ${name}`);
  } finally {
    child.kill('SIGKILL');
  }
}

const valueOf = async (send, expression) =>
  (await send('Runtime.evaluate', { expression, awaitPromise: true })).result
    ?.value;

/** With such a variable or argument, others could read the planner. */
async function assertClosed(send) {
  await within(20, 'the planner stays closed and says so', async () =>
    /planner stays closed/u.test(
      await valueOf(send, `document.querySelector('h1')?.textContent`)
    )
  );
}

/** Nor may Lumen hold anything of the person then, or start its engine. */
async function assertLumenClosed(bar, pages) {
  await valueOf(bar, `document.querySelector('[data-app="lumen"]').click()`);
  const page = await within(20, 'Lumen shows a page of the app', async () =>
    (await pages()).find(({ title }) => title === 'Lumen')
  );
  const send = await attach(page);
  await within(20, 'Lumen offers samples only and says so', async () =>
    /Only samples/u.test(
      await valueOf(send, `document.querySelector('h1')?.textContent`)
    )
  );
  await sleep(2000);
  if (engines().length) throw new Error('The engine of Lumen runs');
  console.log('PASS Lumen keeps nothing and its engine does not run');
}

const processes = () =>
  execFileSync('ps', ['-axo', 'pid=,args='], { encoding: 'utf8' })
    .split('\n')
    .filter((row) => row.includes(`/${PRODUCT}.app/Contents/`));
const engines = () => processes().filter((row) => row.includes('/lumen/'));

const storedValue = async (send) =>
  (await send('Network.getCookies', { urls: [ORIGIN] })).cookies?.find(
    (cookie) => cookie.name === COOKIE
  )?.value;

const userData =
  extra.find((word) => word.startsWith('--user-data-dir='))?.slice(16) ??
  join(homedir(), 'Library/Application Support', SWITCHED_DATA_NAME);
/** The app keeps a download here until the person has pressed "Save". */
const unsaved = join(userData, 'Unsaved downloads');
const heldDownloads = async () =>
  (await readdir(unsaved)).map((name) => join(unsaved, name, 'download'));

/**
 * macOS checks a downloaded file on opening only if it carries this mark.
 */
async function assertQuarantined(send) {
  await send('Runtime.evaluate', {
    expression: `Object.assign(document.createElement('a'), {
      download: '${download}',
      href: URL.createObjectURL(new Blob(['smoke'])),
    }).click()`,
    userGesture: true,
  });
  await within(20, 'a download carries the quarantine mark', async () => {
    const [held] = await heldDownloads();
    return execFileSync('xattr', ['-p', 'com.apple.quarantine', held], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  });
}

/** A file is written only after "Save", and nobody pressed it. */
async function assertNothingSaved() {
  for (const place of ['', 'Desktop', 'Documents', 'Downloads'])
    if (existsSync(join(homedir(), place, download)))
      throw new Error(`Written without "Save": ${place}`);
  if ((await heldDownloads()).length) throw new Error('A download is left');
  console.log('PASS a download is written only after "Save"');
}

/** A call that listens for devices nearby makes macOS ask the person. */
async function assertListensToNobody(send) {
  const made = await valueOf(
    send,
    `(async () => {
      const call = new RTCPeerConnection();
      call.createDataChannel('smoke');
      await call.setLocalDescription(await call.createOffer());
      await new Promise((done) => setTimeout(done, 2000));
      return call.localDescription.type;
    })()`
  );
  if (made !== 'offer') throw new Error('No call could be made');
  const own = processes().map((row) => row.trim().split(' ')[0]);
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

/**
 * Node would make this folder at the start, write into it while the app quits,
 * and read from it at the next start, before the app's first line.
 */
function assertNoCompiledCode() {
  if (existsSync(compiled))
    throw new Error('Node uses a folder that a variable names');
  console.log('PASS a variable cannot name a folder for compiled code');
}

const support = join(homedir(), 'Library/Application Support');
/** Previews had these folders. The first one had this app's bundle ID as well. */
const OLDER = ['Tuturuuu Desktop Nightly', 'Tuturuuu Nightly'];
/** In the same order, where they look for updates. */
const OLDER_FEEDS = [
  'https://github.com/tutur3u/platform/releases/download/desktop-nightly-latest/releases.json',
  'https://github.com/tutur3u/platform/releases/download/desktop-preview-latest/releases.json',
];

/** Invented files. A folder that is already there stops the test. */
async function makeOlderData() {
  for (const name of OLDER) {
    await mkdir(join(support, name));
    for (const part of ['Lumen', 'This Mac', 'Local Storage'])
      await mkdir(join(support, name, part));
    for (const file of ['Local State', 'Cookies', 'Lumen/lumen.db', 'started'])
      await writeFile(join(support, name, file), randomUUID());
  }
}

/** Every name with its content and the times of its last changes. */
async function olderData() {
  const rows = [];
  for (const name of OLDER)
    for (const entry of [
      '',
      ...(await readdir(join(support, name), { recursive: true })),
    ]) {
      const path = join(support, name, entry);
      const held = await open(path);
      const about = await held.stat();
      const content = about.isFile() ? await held.readFile() : '';
      await held.close();
      const sum = createHash('sha256').update(content).digest('hex');
      rows.push([path, about.mode, about.mtimeMs, about.ctimeMs, sum].join());
    }
  return rows.sort().join('\n');
}

/** An update offered there would replace a preview without a word. */
async function assertNothingForOlder() {
  for (const address of OLDER_FEEDS)
    await within(60, `nothing lies at ${address}`, async () => {
      const { status } = await fetch(address, { cache: 'no-store' });
      return status === 404;
    });
  console.log('PASS older previews find no update');
}

const hasEntry = (name) =>
  spawnSync(
    'security',
    ['find-generic-password', '-s', `${name} Safe Storage`],
    { stdio: 'ignore' }
  ).status === 0;

/** With its switch, this test must not reach the sign-in of a person. */
async function assertDataPlaces() {
  if (!hasEntry(SWITCHED_DATA_NAME))
    throw new Error('The keychain entry of this test is missing');
  if (extra.length) return;
  if (hasEntry(DATA_NAME))
    throw new Error('A start with a switch uses the entry of a person');
  const found = (await readdir(support)).filter((name) =>
    name.startsWith('Tuturuuu')
  );
  if (found.sort().join() !== [SWITCHED_DATA_NAME, ...OLDER].sort().join())
    throw new Error(`Unexpected data folders: ${found.join(', ')}`);
}

const value = randomUUID();
await mkdir(output);
if (!extra.length) {
  await assertNothingForOlder();
  await makeOlderData();
}
const older = extra.length ? '' : await olderData();
await session(
  'starts without a website, shows the sign-in page and quits',
  async (send) => {
    try {
      await within(60, 'the sign-in page shows its email field', () =>
        valueOf(
          send,
          `/\\/login$/.test(location.pathname) &&
          document.querySelector('input[autocomplete="username"]')?.checkVisibility()`
        )
      );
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
  },
  { NODE_COMPILE_CACHE: compiled }
);
assertNoCompiledCode();
await assertNothingSaved();
await assertDataPlaces();
console.log('PASS a start with a switch has a folder and an entry of its own');
await session('keeps the session after a restart', assertStored);
await rm(app, { recursive: true });
await rename(replacement, app);
await session('keeps the session after an update', assertStored);
if (!extra.length) {
  if ((await olderData()) !== older)
    throw new Error('The data of an older preview was changed');
  console.log('PASS the data of older previews is as it was');
  await assertNothingForOlder();
}
