// Usage: network-check.mjs FIRST SECOND, on a hosted Mac only.
// Checks that the app asks before it uses the local network. Both arguments
// are signed apps, which do the same things one after the other while macOS
// writes down what it notices. With the first app it must notice nothing. The
// second app shows that this Mac notices at all: without that, nothing is
// proven. The public log holds counts only.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { openSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ORIGIN = 'https://tuturuuu.com';
/** Both apps are fixed previews and keep the names they had. */
const PRODUCT = 'Tuturuuu (Nightly)';
const DATA_NAME = 'Tuturuuu Nightly';
/** The second app is an older one. It had this folder and opened the website. */
const OLD_DATA_NAME = 'Tuturuuu Desktop Nightly';
// A network from the range for examples, so nobody answers there.
const ADDRESS = '2001:db8:1:1::10';
const GATEWAY = '2001:db8:1:1::1';
const NEIGHBOR = '2001:db8:1:1::99';
const NOTICE = 'Got local network blocked';
const QUESTION = /prompting for|Showing local network alert/u;
const LIMITS = { encoding: 'utf8', killSignal: 'SIGKILL', timeout: 60_000 };

const run = (command, ...args) =>
  execFileSync(command, args, { ...LIMITS, stdio: 'pipe' });

/** What macOS wrote down, from the lines of `log stream --style ndjson`. */
export function readNotices(text) {
  const found = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      // The last line may be cut off.
      continue;
    }
    const message = entry.eventMessage ?? '';
    const question = QUESTION.test(message);
    if (!question && !message.includes(NOTICE)) continue;
    const time = entry.timestamp
      .replace(' ', 'T')
      .replace(/(\.\d{3})\d*([+-]\d\d)(\d\d)$/u, '$1$2:$3');
    found.push({
      at: Date.parse(time),
      pid: Number(message.match(/pid: (\d+),/u)?.[1]),
      question,
    });
  }
  return found;
}

/** How often macOS stopped one of these processes in each span of time. */
export const countIn = (spans, pids, notices) =>
  spans.map(
    ({ from, to }) =>
      notices.filter(
        ({ at, pid, question }) =>
          !question && pids.has(pid) && at >= from && at < to
      ).length
  );

/**
 * `reported` counts every line while the first app ran, also those that name
 * no process of it. `stopped` counts the second app's notices for each request.
 */
export function verdict({ first, second }) {
  if (first.own > 0 || first.listeners.some((count) => count > 0))
    return 'FAIL';
  const complete =
    first.listeners.length === 3 &&
    first.reported === 0 &&
    second.stopped.length === 3 &&
    second.stopped.every((count) => count > 0) &&
    second.questions > 0;
  return complete ? 'PASS' : 'NOT PROVEN';
}

async function within(seconds, what, probe) {
  const end = Date.now() + seconds * 1000;
  do {
    try {
      const value = await probe();
      if (value) return value;
    } catch {
      // Not there yet.
    }
    await sleep(250);
  } while (Date.now() < end);
  throw new Error(`Timed out: ${what}`);
}

/* The next three run in the page of the app. */

async function call(address, port) {
  const servers = [
    'stun:stun.cloudflare.com:3478',
    'turn:turn.cloudflare.com:3478?transport=udp',
    'turn:turn.cloudflare.com:3478?transport=tcp',
    'turns:turn.cloudflare.com:5349?transport=tcp',
  ];
  const caller = new RTCPeerConnection({
    iceServers: [{ urls: servers, username: 'x', credential: 'x' }],
    bundlePolicy: 'max-bundle',
  });
  const answerer = new RTCPeerConnection();
  const plain = ({ type, sdp }) => ({
    type,
    sdp: sdp
      .split('\r\n')
      .filter((line) => !line.startsWith('a=candidate'))
      .join('\r\n'),
  });
  caller.addTransceiver('audio');
  caller.addTransceiver('video');
  caller.createDataChannel('check');
  await caller.setLocalDescription(await caller.createOffer());
  await answerer.setRemoteDescription(plain(caller.localDescription));
  await answerer.setLocalDescription(await answerer.createAnswer());
  await caller.setRemoteDescription(plain(answerer.localDescription));
  await caller.addIceCandidate({
    candidate: `candidate:1 1 udp 2130706431 ${address} ${port} typ host`,
    sdpMid: '0',
    sdpMLineIndex: 0,
  });
  await new Promise((done) => setTimeout(done, 3000));
  let sent = 0;
  for (const entry of (await caller.getStats()).values())
    if (entry.type === 'candidate-pair') sent += entry.requestsSent;
  const own = caller.localDescription.sdp.match(/a=candidate/gu)?.length ?? 0;
  caller.close();
  answerer.close();
  return { own, sent };
}

async function request(url) {
  await Promise.race([
    fetch(url, { mode: 'no-cors' }).catch(() => {}),
    new Promise((done) => setTimeout(done, 1500)),
  ]);
}

async function picture(url) {
  await new Promise((done) => {
    const image = new Image();
    image.onload = done;
    image.onerror = done;
    setTimeout(done, 1500);
    image.src = url;
  });
}

const NEAR = `https://[${NEIGHBOR}]:5000`;
const NEAR_REQUESTS = [
  [request, `${NEAR}/a`],
  [picture, `${NEAR}/a.png`],
  [call, NEIGHBOR, 5000],
];

/** The processes of one app, by its whole path. */
const processesOf = (app) =>
  run('ps', '-axo', 'pid=,args=')
    .split('\n')
    .map((row) => row.trim().match(/^(\d+) (.+)$/u))
    .filter((row) => row?.[2].startsWith(`${app}/Contents/`))
    .map(([, pid, command]) => ({
      pid: Number(pid),
      main: command.startsWith(`${app}/Contents/MacOS/`),
    }));

/** How many of them listen for devices nearby. */
function listeners(app, pids) {
  const now = processesOf(app).map(({ pid }) => pid);
  if (now.length < 3) throw new Error('The processes of the app are missing');
  for (const pid of now) pids.add(pid);
  // It ends with 1 when it finds nothing.
  const { error, status, stderr, stdout } = spawnSync(
    'lsof',
    ['-nP', '-a', '-iUDP:5353', '-p', now.join()],
    LIMITS
  );
  if (error || stderr.trim() || (status !== 0 && status !== 1))
    throw new Error('The list of listeners is not complete');
  return stdout.split('\n').filter((row) => row.includes(':5353')).length;
}

function joinNetwork(card) {
  run(
    'sudo',
    '-n',
    'ifconfig',
    card,
    'inet6',
    ADDRESS,
    'prefixlen',
    '64',
    'alias'
  );
  run('sudo', '-n', 'route', '-n', 'add', '-inet6', 'default', GATEWAY);
  if (!run('ifconfig', card).includes(ADDRESS))
    throw new Error('This Mac did not join the network');
}

function leaveNetwork(card) {
  for (const args of [
    ['route', '-n', 'delete', '-inet6', 'default', GATEWAY],
    ['ifconfig', card, 'inet6', ADDRESS, '-alias'],
  ])
    spawnSync('sudo', ['-n', ...args], { ...LIMITS, stdio: 'ignore' });
}

/** One page of the running app, by the beginning of its address. */
async function connect(data, what, address) {
  const socket = await within(60, what, async () => {
    const [port] = readFileSync(join(data, 'DevToolsActivePort'), 'utf8').split(
      '\n'
    );
    const pages = await fetch(`http://127.0.0.1:${port}/json/list`);
    const page = (await pages.json()).find(
      ({ type, url }) => type === 'page' && url.startsWith(address)
    );
    return page && new WebSocket(page.webSocketDebuggerUrl);
  });
  await once(socket, 'open');
  const waiting = new Map();
  let last = 0;
  socket.addEventListener('message', ({ data: text }) => {
    const { id, result, error } = JSON.parse(text);
    const done = waiting.get(id);
    waiting.delete(id);
    if (typeof done === 'function') done(error ? { error } : result);
  });
  const send = async (method, params = {}) => {
    const answer = await Promise.race([
      new Promise((done) => {
        waiting.set(++last, done);
        socket.send(JSON.stringify({ id: last, method, params }));
      }),
      sleep(30_000, undefined, { ref: false }),
    ]);
    if (!answer || answer.error || answer.exceptionDetails)
      throw new Error(`The page did not answer: ${method}`);
    return answer;
  };
  const inPage = async (work, ...args) => {
    const { result } = await send('Runtime.evaluate', {
      expression: `(${work})(...${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    return result.value;
  };
  return { inPage, send, close: () => socket.close() };
}

/** The app opens the website only when a person asks for it. */
async function askForWebsite(data) {
  const bar = await connect(data, 'the app shows its bar', 'data:');
  await within(20, 'the bar has its button', () =>
    bar.inPage(() => {
      const button = document.querySelector('[data-app="user"]');
      button?.click();
      return button !== null;
    })
  );
  bar.close();
}

async function quit(app) {
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    for (const { pid, main } of processesOf(app))
      if (main || signal === 'SIGKILL')
        try {
          process.kill(pid, signal);
        } catch {
          // It has just ended.
        }
    for (let turn = 0; turn < 40; turn++) {
      if (!processesOf(app).length) return;
      await sleep(250);
    }
  }
  throw new Error('The app did not end');
}

/** One app: a call, a new network, and three requests to a neighbor in it. */
async function use(app, card, { name, asks }) {
  const data = join(homedir(), 'Library/Application Support', name);
  rmSync(data, { force: true, recursive: true });
  run('codesign', '--verify', '--deep', '--strict', app);
  run('spctl', '--assess', '--type', 'execute', app);
  const began = Date.now();
  const pids = new Set();
  const heard = [];
  const spans = [];
  run('open', '-g', '-n', '-a', app, '--args', '--remote-debugging-port=0');
  try {
    if (asks) await askForWebsite(data);
    const { close, inPage, send } = await connect(
      data,
      'the app opens the website',
      `${ORIGIN}/`
    );
    await send('Page.enable');
    await send('Page.setBypassCSP', { enabled: true });
    await send('Page.navigate', { url: `${ORIGIN}/terms` });
    await sleep(4000);
    heard.push(listeners(app, pids));
    const { own, sent } = await inPage(call, '141.101.90.2', 1473);
    if (!own || !sent) throw new Error('No call could be made');
    heard.push(listeners(app, pids));
    // An app that listens for devices nearby hears this one.
    const device = spawn(
      'dns-sd',
      ['-R', 'check', '_http._tcp', 'local', '9'],
      { stdio: 'ignore' }
    );
    device.on('error', () => {});
    await sleep(6000);
    if (device.exitCode !== null || !device.pid)
      throw new Error('No device could be announced');
    device.kill();
    joinNetwork(card);
    await sleep(8000);
    heard.push(listeners(app, pids));
    await inPage(call, ADDRESS, 5000);
    for (const [work, ...args] of NEAR_REQUESTS) {
      const from = Date.now();
      await inPage(work, ...args);
      await sleep(400);
      spans.push({ from, to: Date.now() });
    }
    await sleep(2500);
    listeners(app, pids);
    close();
  } finally {
    leaveNetwork(card);
    await quit(app);
  }
  // Late lines count too.
  await sleep(3000);
  return { began, ended: Date.now(), listeners: heard, pids, spans };
}

async function main() {
  if (
    process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
    process.platform !== 'darwin'
  )
    throw new Error('This check changes the network. Use a hosted Mac');
  const [first, second] = process.argv
    .slice(2)
    .map((folder) => join(resolve(folder), `${PRODUCT}.app`));
  if (!second) throw new Error('Two folders with an app are needed');
  const card = run('route', '-n', 'get', 'default').match(
    /interface: (\S+)/u
  )[1];
  const path = join(process.env.RUNNER_TEMP, 'network-check.ndjson');
  const log = spawn(
    '/usr/bin/log',
    [
      'stream',
      '--info',
      '--style',
      'ndjson',
      '--predicate',
      'subsystem == "com.apple.networkextension" AND eventMessage CONTAINS[c] "local network"',
    ],
    { stdio: ['ignore', openSync(path, 'w', 0o600), 'ignore'] }
  );
  log.on('error', () => {});
  await sleep(3000);
  const seen = ({ began, ended }) =>
    readNotices(readFileSync(path, 'utf8')).filter(
      ({ at }) => at >= began && at < ended
    );
  try {
    const one = await use(first, card, { name: DATA_NAME, asks: true });
    const early = seen(one);
    const result = {
      reported: early.length,
      // Only this app runs, so a question is about it.
      own: early.filter(({ pid, question }) => question || one.pids.has(pid))
        .length,
      listeners: one.listeners,
    };
    console.log(
      `First app: ${result.own} notices of its own, ${result.reported} in all, listeners ${result.listeners}`
    );
    const two = await use(second, card, { name: OLD_DATA_NAME, asks: false });
    const late = seen(two);
    const control = {
      stopped: countIn(two.spans, two.pids, late),
      questions: late.filter(({ question }) => question).length,
    };
    console.log(
      `Second app: notices for each request ${control.stopped}, questions ${control.questions}`
    );
    if (log.exitCode !== null) throw new Error('macOS stopped its log');
    return verdict({ first: result, second: control });
  } finally {
    log.kill();
  }
}

if (import.meta.main) {
  const result = await main().catch((error) => {
    // Only what this file says itself. A failed command would say more.
    const known = error?.status === undefined && !error?.code;
    console.log(known ? error.message : 'A command on this Mac failed');
    return 'NOT PROVEN';
  });
  console.log(`RESULT ${result}`);
  process.exit(result === 'PASS' ? 0 : 1);
}
