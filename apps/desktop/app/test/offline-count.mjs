// Usage: node test/offline-count.mjs [a packaged app], after `bun run build` and
// `bun run build:pages`, on a Mac with a screen. It counts the connections of
// every process of the app while Offline mode is on, twice: each name leads to
// a made-up website in this file, and `nettop` of macOS sees whoever goes past
// that, helpers too. First both have to notice what is there on purpose.
// It uses a folder of its own that is thrown away, and nobody's account.
// Its windows come to the front. So it starts only when nobody has touched the
// Mac for ten minutes, and ends at once when somebody does. A packaged app takes
// over the links of the installed one, so that part runs only on a CI machine.
import { execFile, execFileSync, fork, spawn } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const AWAY_S = 600;
/** How long nobody has touched the keyboard or the mouse. Null: not known. */
const away = () =>
  new Promise((resolve) =>
    execFile(
      '/usr/sbin/ioreg',
      ['-r', '-d', '1', '-k', 'HIDIdleTime'],
      (error, out) => {
        const all = [...out.matchAll(/"HIDIdleTime" = (\d+)/g)];
        const times = all.map(([, time]) => Number(time) / 1e9);
        resolve(error || !times.length ? null : Math.min(...times));
      }
    )
  );
const isAway = async () => ((await away()) ?? 0) >= AWAY_S;
if (!(await isAway())) {
  process.stdout.write('NOT STARTED: somebody may be using this Mac\n');
  process.exit(2);
}
if (process.argv[2] && !process.env.CI) {
  process.stdout.write('NOT STARTED: no packaged app on the Mac of a person\n');
  process.exit(2);
}

const root = mkdtempSync(join(tmpdir(), 'offline-count-'));
const FOLDER = join(root, 'app');
mkdirSync(FOLDER);
const put = (name, value) =>
  writeFileSync(join(FOLDER, name), JSON.stringify(value));
writeFileSync(join(FOLDER, 'started'), '');
put('place.json', { place: 'account' });
put('look.json', { appRows: 'all' });
const pins =
  'tasks calendar chat drive mail meet finance notes docs contacts habits'.split(
    ' '
  );
put('bar.json', { out: pins, in: pins });

const say = (text) => process.stdout.write(`${text}\n`);
let red = 0;
const check = (name, isRight, more = '') => {
  if (!isRight) red += 1;
  say(`${isRight ? 'ok   ' : 'RED  '} ${name}${more ? ` (${more})` : ''}`);
};

/** The made-up website: each connection counts, also one without a word. */
const [key, cert] = ['key.pem', 'cert.pem'].map((name) => join(root, name));
execFileSync(
  '/usr/bin/openssl',
  [
    ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1'],
    ...['-subj', '/CN=tuturuuu.com', '-keyout', key, '-out', cert],
  ],
  { stdio: 'ignore' }
);
let inside = [];
const server = createServer(
  { key: readFileSync(key), cert: readFileSync(cert) },
  ({ headers, url = '' }, answer) => {
    // Without what an address may carry after its path.
    inside.push(`${headers.host}${url.split('?')[0]}`);
    // Something is always under way there, until the other side ends it.
    if (url.startsWith('/never-ends/')) {
      const isFile = url.endsWith('/file');
      answer.writeHead(200, {
        'content-type': isFile ? 'application/octet-stream' : 'text/html',
        ...(isFile && { 'content-disposition': 'attachment' }),
      });
      const more = setInterval(() => answer.write('made up '), 200);
      answer.on('close', () => clearInterval(more));
      return;
    }
    const isPage = headers.accept?.includes('text/html');
    answer.writeHead(isPage ? 200 : 404, { 'content-type': 'text/html' });
    answer.end(
      isPage ? '<!doctype html><title>Made up</title><h1>Made up' : ''
    );
  }
);
let connections = 0;
const open = new Set();
server.on('connection', (socket) => {
  connections += 1;
  open.add(socket);
  socket.on('error', () => {});
  socket.on('close', () => open.delete(socket));
});
server.on('tlsClientError', () => {});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const PORT = String(server.address().port);

/** Every process of the app that there has been, by its number. */
const ours = new Map();
const lookAt = () =>
  new Promise((resolve) =>
    execFile('/bin/ps', ['-axo', 'pid=,ppid=,comm='], (error, out) => {
      if (error) return resolve();
      const all = out.split('\n').map((line) => {
        const [, pid, parent, name] =
          /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? [];
        return { pid, parent, name };
      });
      for (let before = -1; before !== ours.size;) {
        before = ours.size;
        for (const { pid, parent, name } of all)
          if (ours.has(parent) && !ours.has(pid) && !name.endsWith('/ps'))
            ours.set(pid, name.split('/').at(-1));
      }
      resolve();
    })
  );
/** Whoever has or had a connection that leaves this Mac, in each second. */
let left = [];
const nettop = spawn(
  '/usr/bin/nettop',
  ['-P', '-x', '-n', '-t', 'external', '-L', '0', '-s', '1'],
  { stdio: ['ignore', 'pipe', 'ignore'] }
);
let seconds = 0;
/** The time of the last look that has come. It may wait in a full pipe. */
let shown = '';
createInterface({ input: nettop.stdout }).on('line', (line) => {
  if (line.startsWith('time,')) seconds += 1;
  else shown = line.slice(0, 8);
  const [, who = '', , , bytesIn, bytesOut] = line.split(',');
  const pid = /\.(\d+)$/.exec(who)?.[1];
  if (pid) left.push({ pid, who, bytes: Number(bytesIn) + Number(bytesOut) });
});
let isOver = false;
const looking = (async () => {
  while (!isOver) {
    await lookAt();
    await sleep(200);
  }
})();

/** What there was since the last time. A program already seen stays in the list
 * of `nettop`, so only a new one, or more bytes, is something new. */
const known = new Map();
async function taken() {
  await lookAt();
  const want = new Date(Date.now() + 2_000).toTimeString().slice(0, 8);
  const end = Date.now() + 30_000;
  while (shown < want && Date.now() < end) await sleep(100);
  if (shown < want) check('nettop goes on', false, shown);
  const out = new Map();
  for (const { pid, who, bytes } of left) {
    if (!ours.has(pid)) continue;
    if (known.has(pid) && known.get(pid) >= bytes) continue;
    known.set(pid, bytes);
    out.set(who, bytes);
  }
  const all = { connections, inside, out: [...out], seconds };
  [connections, inside, left, seconds] = [0, [], [], 0];
  return all;
}
const few = (list) => [...new Set(list)].slice(0, 12).join(', ');

function judge(
  name,
  { connections: count, inside: asked, out, seconds: time }
) {
  const others = out.map(([who, bytes]) => `${who}: ${bytes} bytes`);
  const more = `${count} to the made-up website, ${out.length} processes past it, ${ours.size} processes seen, ${time} looks${asked.length ? `; ${few(asked)}` : ''}${others.length ? `; ${few(others)}` : ''}`;
  if (name === 'online') {
    check('while it is off, the website is asked', count > 0, more);
    check(
      'a program past the gate is noticed',
      others.some((one) => one.startsWith('perl')),
      few(others)
    );
  } else if (name.startsWith('offline')) {
    check(`${name}: nothing connects`, !count && !out.length && time > 0, more);
    check(`${name}: nothing is left open`, open.size === 0, `${open.size}`);
  } else if (name === 'online again')
    check('off again, the website is asked again', count > 0, more);
  else say(`note  ${name}: ${more}`);
}

/** The app that runs now. It goes as soon as somebody touches the Mac. */
let running = null;
let isBack = false;
const guarding = (async () => {
  while (!isOver) {
    if (!(await isAway())) {
      isBack = true;
      running?.kill('SIGKILL');
    }
    await sleep(500);
  }
})();
async function begins() {
  if (!(await isAway())) isBack = true;
  if (isBack) throw new Error('Somebody is using this Mac');
}

const electron = createRequire(import.meta.url)('electron');
const entry = fileURLToPath(new URL('offline-app.mjs', import.meta.url));
async function start(step) {
  await begins();
  const one = fork(entry, [step], {
    execPath: electron,
    execArgv: [],
    env: { ...process.env, FOLDER, PORT },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  running = one;
  ours.set(String(one.pid), 'the app');
  one.on('message', async (message) => {
    if (message.what === 'red')
      check(`${message.step}`, false, message.message);
    if (message.what === 'used')
      say(
        `note  opened ${message.names.join(', ')}, with ${message.questions} questions`
      );
    if (message.what !== 'part') return;
    judge(message.name, await taken());
    if (one.connected) one.send('go on');
  });
  // It must not stay open for good. Only this one, which was started here.
  const limit = setTimeout(() => one.kill('SIGKILL'), 240_000);
  const code = await new Promise((resolve) => one.on('exit', resolve));
  clearTimeout(limit);
  running = null;
  check(`${step} came to its end`, code === 0, `exit ${code}`);
  await taken();
}

/** The finished app, with all that is packed with it, starts in the mode. */
async function packaged(path) {
  for (const on of [true, false]) {
    await begins();
    put('offline.json', { on, turn: 1 });
    const one = spawn(
      path,
      [
        ...[`--user-data-dir=${FOLDER}`, '--use-mock-keychain'],
        ...['--ignore-certificate-errors', '--no-proxy-server'],
        `--host-resolver-rules=MAP * 127.0.0.1:${PORT}`,
      ],
      { stdio: 'ignore' }
    );
    running = one;
    ours.set(String(one.pid), 'the packaged app');
    const gone = new Promise((resolve) => one.on('exit', resolve));
    await sleep(20_000);
    const isThere = one.exitCode === null;
    check('the packaged app runs', isThere);
    judge(on ? 'offline, packaged' : 'online again', await taken());
    // Only this one, which was started here.
    if (isThere) one.kill();
    await Promise.race([gone, sleep(8_000)]);
    if (one.exitCode === null && one.signalCode === null) one.kill('SIGKILL');
    running = null;
    await taken();
  }
}

try {
  await sleep(1_500);
  for (const step of ['sign-in', 'first', 'second']) await start(step);
  const path = process.argv[2];
  if (path) await packaged(path);
} catch (error) {
  check('the count', false, error.message);
}
isOver = true;
await looking;
await guarding;
nettop.kill();
for (const socket of open) socket.destroy();
server.close();
rmSync(root, { recursive: true, force: true, maxRetries: 5 });
say(
  'note  Every name leads to this Mac here, and a look-up of a name by macOS itself is not seen'
);
say(
  `note  counted: ${[...new Set(ours.values())].join(', ')}. Without a packaged app, Lumen's engine is NOT among them`
);
if (isBack) say('RESULT STOPPED: somebody is using this Mac');
else say(red ? `RESULT RED ${red}` : 'RESULT GREEN');
process.exit(isBack ? 2 : red ? 1 : 0);
