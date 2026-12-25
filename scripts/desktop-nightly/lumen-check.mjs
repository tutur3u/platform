// Usage: lumen-check.mjs APP NEW_FOLDER [archive|orders], on a hosted Mac only.
// With "orders", only on this branch: many unusual starts, part by part.
// With "archive", after a run without it: saves Lumen's files as a TAR archive
// in macOS's own window and opens it.
// Uses Lumen in the signed app as a person does. Every entry is made up. The
// log is public: it gets the short name of each check, PASS or FAIL, and for
// some a number or a fixed word. NEW_FOLDER keeps nothing worth uploading.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA_NAME, PRODUCT } from './app-info.mjs';
import {
  addRecord,
  answersFromIt,
  call,
  hasRecord,
  keyPlace,
  readKey,
  refusesOthers,
  saveKey,
} from './lumen-use.mjs';

// Only the two variables together stand for a hosted machine.
if (
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'darwin'
)
  throw new Error('This check changes the login keychain: hosted Macs only');
const [app, folder] = process.argv.slice(2, 4).map((path) => resolve(path));
const isArchive = process.argv[4] === 'archive';
const isOrders = process.argv[4] === 'orders';
if (!folder) throw new Error('An app and a folder are needed');
process.umask(0o077);

const support = join(homedir(), 'Library/Application Support', DATA_NAME);
const lumen = join(support, 'Lumen');
const data = join(lumen, 'data');
const engineFile = join(app, 'Contents/Resources/lumen/lumen');
const hands = join(folder, 'hands');
const closer = join(folder, 'closer');
const elsewhere = join(folder, 'elsewhere');
/** Of a keychain and a key that are made up for this run. */
const PASSWORD = 'made-up';
const KEY = `sk-made-up-${randomUUID()}`;
/** Under this name the engine keeps keys. */
const SERVICE = 'com.tutur3u.lumen';
/** The app gives a stopping engine a little less. */
const GONE_SECONDS = 7;
const MINUTES = isOrders ? 20 : 6;
const RETURN = '36';
/** What the app can say in Lumen's place. */
const TITLES = [
  'Lumen stopped unexpectedly',
  'Lumen could not start',
  'Opening Lumen',
  'Only samples for now',
];
const LIMITS = { encoding: 'utf8', killSignal: 'SIGKILL', timeout: 90_000 };

/** What a command says stays out of the log, also when it fails. */
const run = (command, ...args) =>
  execFileSync(command, args, { ...LIMITS, stdio: 'pipe' });
const works = (command, ...args) =>
  spawnSync(command, args, { ...LIMITS, stdio: 'ignore' }).status === 0;
/** For commands that also end with an error when they find nothing. */
function said(command, ...args) {
  const { error, stdout } = spawnSync(command, args, LIMITS);
  if (error) throw error;
  return stdout;
}

let failed = 0;
let last = 'the start';
/** The word is a number or a fixed code, never a path or an entry. */
function check(name, passed, word = '') {
  const more = /^[\w ,.-]{1,60}$/u.test(word) ? ` (${word})` : '';
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${more}`);
  last = name;
  if (!passed) failed += 1;
}

async function until(seconds, probe) {
  const end = Date.now() + seconds * 1000;
  do {
    const value = await probe();
    if (value) return value;
    await sleep(200);
  } while (Date.now() < end);
  return null;
}

/** Processes by the start of their line: the program's path, then arguments. */
const processesOf = (start) =>
  run('/bin/ps', '-axww', '-o', 'pid=,ppid=,args=')
    .split('\n')
    .map((line) => line.trim().match(/^(\d+) +(\d+) (.*)$/u))
    .filter((parts) => parts?.[3].startsWith(start))
    .map(([, pid, parent]) => ({ pid: Number(pid), parent: Number(parent) }));
/** The engine and the program that watches it are the same file. */
const nobodyOfLumen = () => processesOf(engineFile).length === 0;
const engines = () => processesOf(`${engineFile} start --port `);
const guardians = () => {
  const running = engines().map(({ pid }) => pid);
  return processesOf(engineFile).filter(({ pid }) => !running.includes(pid));
};
const program = join(app, 'Contents/MacOS', PRODUCT);
/** The app itself, not its helpers, which have other names. */
const appProcess = () => processesOf(program)[0]?.pid ?? null;

/** Where one process waits for connections. */
const waitsAt = (pid) =>
  said('lsof', '-nP', '-a', '-p', `${pid}`, '-iTCP', '-sTCP:LISTEN', '-Fn')
    .split('\n')
    .filter((line) => line.startsWith('n'));

/** One start of the app, without the variables of this test. */
class Started {
  constructor(pid) {
    this.pid = pid;
  }
  static async find() {
    const pid = await until(15, appProcess);
    if (!pid) throw new Error('The app did not start');
    return new Started(pid);
  }
  static open() {
    const { HOME, PATH, TMPDIR, USER } = process.env;
    execFileSync('open', ['-a', app], {
      ...LIMITS,
      env: { HOME, PATH, TMPDIR, USER },
      stdio: 'pipe',
    });
    return Started.find();
  }
  /** Straight from its file, with arguments or a variable. */
  static run(args, env = {}) {
    const { HOME, PATH, TMPDIR, USER } = process.env;
    spawn(program, args, {
      detached: true,
      env: { HOME, PATH, TMPDIR, USER, ...env },
      // The last two are the ones that a debugger's pipe would use.
      stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
    })
      .on('error', () => {})
      .unref();
    return Started.find();
  }
  #use = (...args) => works(hands, String(this.pid), ...args);
  shows = (pattern, seconds = 10) =>
    this.#use('wait', String(seconds), pattern);
  press = (pattern) => this.#use('press', pattern);
  menu = (...names) => this.#use('menu', ...names);
  /** The same press, with its answer as one fixed word. */
  menuAnswer(...names) {
    const answer = said(hands, String(this.pid), 'menu', ...names).trim();
    if (answer === `chose ${names.at(-1)}`) return 'chosen';
    if (answer === 'cannot be chosen') return 'refused';
    return answer.startsWith('no menu') ? 'missing' : 'ended';
  }
  closeWindow = () => works(closer, String(this.pid));
  get isRunning() {
    return appProcess() === this.pid;
  }
  /** Chooses Lumen in the menu and waits for its engine. */
  async lumen() {
    if (!this.menu('Go', 'Lumen')) throw new Error('Lumen is not in the menu');
    return this.engine();
  }
  async engine() {
    const session = await until(60, sessionNow);
    if (!session) throw new Error('The engine does not answer');
    return session;
  }
  /** Ends the engine from outside; the app has to say exactly this. */
  async says(name, guardian, title) {
    process.kill(guardian, 'SIGKILL');
    check(`${name} 1`, Boolean(await until(GONE_SECONDS, nobodyOfLumen)));
    const isSaid = this.shows(`^${title}$`);
    const seen = isSaid ? '' : TITLES.find((one) => this.shows(one, 0));
    check(`${name} 2`, isSaid, seen ?? 'no title');
    check(`${name} 3`, this.press('^Try again$'));
    return this.engine();
  }
  async quit() {
    process.kill(this.pid, 'SIGTERM');
    if (await until(15, () => !this.isRunning)) return;
    process.kill(this.pid, 'SIGKILL');
    throw new Error('The app did not quit');
  }
}

/** What the running engine wrote into its folder, once it answers. */
async function sessionNow() {
  try {
    const { pid, port, open } = JSON.parse(
      readFileSync(join(data, 'lumen.pid'), 'utf8')
    );
    const engine = engines().find((one) => one.pid === pid);
    if (!engine || open !== false) return null;
    const secret = readFileSync(join(data, 'session-token'), 'utf8').trim();
    const session = {
      origin: `http://127.0.0.1:${port}`,
      secret,
      pid,
      guardian: engine.parent,
    };
    return (await call(session, 'GET', 'meta')).status === 200 ? session : null;
  } catch {
    return null;
  }
}

const filesIn = (root) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
const isWritten = (text, root) =>
  filesIn(root).some((path) => {
    const bytes = readFileSync(path);
    return bytes.includes(text) || bytes.includes(Buffer.from(text, 'utf16le'));
  });
/** One checksum over the names and bytes of everything that Lumen keeps. */
function checksum() {
  const hash = createHash('sha256');
  for (const file of filesIn(lumen).sort())
    hash.update(`${file}\0`).update(readFileSync(file));
  return hash.digest('hex');
}

/** The first keychain in the list is where the engine saves a key. */
function newKeychain() {
  const path = join(homedir(), 'Library/Keychains/lumen-check.keychain-db');
  run('security', 'create-keychain', '-p', PASSWORD, path);
  run('security', 'unlock-keychain', '-p', PASSWORD, path);
  run('security', 'set-keychain-settings', path);
  run('security', 'list-keychains', '-d', 'user', '-s', path);
  run('security', 'default-keychain', '-d', 'user', '-s', path);
}
/** The part of macOS that asks the person. Nobody answers here. */
const isAsking = () => said('pgrep', '-x', 'SecurityAgent').trim() !== '';

async function firstUse() {
  const started = await Started.open();
  // Until somebody has chosen how to start, no menu leads anywhere.
  check('choice 1', started.press('^Start on this Mac$'));
  const session = await started.lumen();
  check('start 1', true);
  check('start 2', started.shows('^(Explorer|Datasets|Open menu)$', 30));
  check('place 1', (statSync(data).mode & 0o077) === 0);
  check('place 2', !existsSync(join(homedir(), '.lumen')));
  check('others 1', await refusesOthers(session));
  const own = [`n127.0.0.1:${new URL(session.origin).port}`];
  check('others 2', waitsAt(session.pid).join() === own.join());
  for (const [number, method, path] of [
    [1, 'GET', 'update/status'],
    [2, 'POST', 'update/run'],
  ]) {
    const body = method === 'POST' ? {} : undefined;
    const { status } = await call(session, method, path, body);
    check(`version ${number}`, status === 404, `${status}`);
  }

  const { list, code } = await addRecord(session);
  check('record 1', list !== null, code);
  const answer = await answersFromIt(session);
  check('answer 1', answer.passed, answer.code);

  const saved = await saveKey(session, KEY);
  check('key 1', saved === '200', saved);
  const place = await keyPlace(session);
  check('key 2', place === 'keychain', place ?? 'none');
  check('key 3', !isAsking());
  await started.quit();
  check('quit 1', Boolean(await until(GONE_SECONDS, nobodyOfLumen)));
  check('key 4', !isWritten(KEY, lumen));
  // Another program asks for it, and gets one of the numbers for "not you".
  const refusal = run(hands, 'asks', SERVICE).trim();
  check('key 5', ['-25308', '-25293'].includes(refusal), refusal);
  return list;
}

async function secondUse(list) {
  let started = await Started.open();
  let session = await started.lumen();
  check('record 2', await hasRecord(session, list));
  // The engine has it in memory only after reading it from the keychain.
  const read = await readKey(session);
  check('key 6', read === '200', read);
  check('key 7', !isAsking());

  // Whether they go on or end does not matter. A new port would.
  check('signal 1', waitsAt(started.pid).length === 0);
  for (const [number, target] of [
    [2, 'guardian'],
    [3, 'pid'],
    [4, 'app'],
  ]) {
    session = await until(3, sessionNow);
    if (!session) {
      started.press('^Try again$');
      session = await started.engine();
    }
    const pid = target === 'app' ? started.pid : session[target];
    process.kill(pid, 'SIGUSR1');
    await sleep(1500);
    const own = `n127.0.0.1:${new URL(session.origin).port}`;
    const isQuiet = waitsAt(pid).every(
      (port) => target === 'pid' && port === own
    );
    const goesOn = works('kill', '-0', `${pid}`);
    check(`signal ${number}`, isQuiet, goesOn ? 'goes on' : 'ended');
  }
  if (started.isRunning) await started.quit();
  check('quit 2', Boolean(await until(GONE_SECONDS, nobodyOfLumen)));

  // Quits right away, and once Lumen is closed and holds nothing back.
  for (const [name, seconds] of [
    ['window', 0],
    ['later', 2],
  ]) {
    started = await Started.open();
    await started.lumen();
    check(`${name} 1`, started.closeWindow());
    check(`${name} 2`, Boolean(await until(GONE_SECONDS, nobodyOfLumen)));
    check(`${name} 3`, started.isRunning);
    await sleep(seconds * 1000);
    if (started.isRunning) await started.quit();
  }

  started = await Started.open();
  // The engine is there before its page. Whoever ends it then hears that Lumen
  // could not start.
  if (!started.menu('Go', 'Lumen')) throw new Error('Lumen is not in the menu');
  const early = await until(30, () => guardians()[0]?.pid);
  if (!early) throw new Error('The engine did not start');
  session = await started.says('early', early, TITLES[1]);
  check('record 3', await hasRecord(session, list));
  // Words of Lumen's own page: it is open.
  check('stop 0', started.shows('^(Explorer|Datasets|Open menu)$', 30));
  session = await started.says('stop', session.guardian, TITLES[0]);
  check('record 4', await hasRecord(session, list));
  process.kill(started.pid, 'SIGKILL');
  check('stop 4', Boolean(await until(GONE_SECONDS, nobodyOfLumen)));
  await until(5, () => !started.isRunning);
}

/** Started in such a way, Lumen offers samples only and starts nothing. */
async function unusualStarts() {
  const before = checksum();
  for (const [name, args, env] of [
    ['order 1', ['--remote-debugging-port=9222']],
    ['order 2', ['--remote-debugging-pipe']],
    ['order 3', [`--user-data-dir=${elsewhere}`]],
    ['order 4', [], { NODE_ENV: 'production' }],
  ]) {
    const started = await Started.run(args, env);
    // A new folder, but nobody is asked how to start: the planner is closed.
    if (name === 'order 3')
      check('choice 2', started.shows('planner stays closed$'));
    const isSaid =
      started.menu('Go', 'Lumen') &&
      started.shows('^Only samples for now$', 20);
    // This shows that `waitsAt` sees a debugger, for the checks of a signal.
    if (name === 'order 1')
      check('signal 5', waitsAt(started.pid).join() === 'n127.0.0.1:9222');
    await sleep(1500);
    check(name, isSaid && nobodyOfLumen());
    await started.quit();
  }
  check('order 5', checksum() === before);
  const isHere = (name) => existsSync(join(elsewhere, 'Lumen', name));
  check('order 6', !isHere('data') && !isHere('samples-only'));
}

/**
 * Notes every program of the app five times a second, in a process of its own:
 * the presses of this check hold everything else here up.
 */
function watch() {
  const notes = join(folder, 'programs');
  writeFileSync(notes, '');
  const loop = 'while sleep 0.2; do ps -axww -o args=; done >> "$1"';
  const watcher = spawn('/bin/sh', ['-c', loop, 'watch', notes], {
    stdio: 'ignore',
  });
  watcher.on('error', () => {});
  /** How often each was seen since the last question. */
  const seen = () => {
    const lines = readFileSync(notes, 'utf8').split('\n');
    writeFileSync(notes, '');
    const count = (start) =>
      lines.filter((line) => line.startsWith(start)).length;
    return { app: count(program), lumen: count(engineFile) };
  };
  return { seen, end: () => watcher.kill() };
}

/** The verdict of `unusualStarts` on each start, and what it is made of. */
async function manyOrders() {
  const { seen, end } = watch();
  await firstUse();
  await sleep(1000);
  const used = seen();
  // So the watcher sees Lumen when there is one.
  check('watch 1', used.app > 0 && used.lumen > 0, `${used.lumen}`);
  const before = checksum();
  const port = ['order 1', ['--remote-debugging-port=9222']];
  const pipe = ['order 2', ['--remote-debugging-pipe']];
  const places = [];
  const rounds = Array.from({ length: 10 }, (_, number) => {
    const place = join(folder, `elsewhere-${number}`);
    places.push(place);
    return [
      port,
      pipe,
      ['order 3', [`--user-data-dir=${place}`]],
      ['order 4', [], { NODE_ENV: 'production' }],
    ];
  });
  const starts = [...rounds.flat(), ...Array(20).fill(pipe)];
  let refused = 0;
  for (const [number, [name, args, env]] of starts.entries()) {
    const label = `${name}, start ${number + 1}`;
    const started = await Started.run(args, env);
    if (name === 'order 3')
      check(`${label}, choice 2`, started.shows('planner stays closed$'));
    const says = () => started.shows('^Only samples for now$', 20);
    const menu = started.menuAnswer('Go', 'Lumen');
    const isSaid = menu === 'chosen' && says();
    await sleep(1500);
    const isNobody = nobodyOfLumen();
    const words = menu === 'chosen' ? (isSaid ? 'yes' : 'no') : 'not asked';
    check(label, isSaid && isNobody, `menu ${menu}, words ${words}`);
    if (menu === 'refused') {
      refused += 1;
      const again = started.menuAnswer('Go', 'Lumen');
      check(`${label}, second press`, again === 'chosen' && says(), again);
      await sleep(1500);
    }
    const { app: own, lumen: others } = seen();
    // At any moment of this start, also between two steps of this check.
    const isQuiet = own > 0 && others === 0 && nobodyOfLumen();
    check(`${label}, no Lumen`, isQuiet, `app ${own}, lumen ${others}`);
    await started.quit();
  }
  end();
  check('order 5', checksum() === before);
  const own = join(homedir(), 'Library/Application Support');
  const isHere = (name) =>
    [...places, join(own, `${DATA_NAME} Test`)].some((place) =>
      existsSync(join(place, 'Lumen', name))
    );
  check('order 6', !isHere('data') && !isHere('samples-only'));
  check('starts', true, `${starts.length}, refused ${refused}`);
}

/** Whether macOS can open the archive, with this file unchanged inside. */
function holds(archive, sum, name) {
  const inside = join(folder, name);
  mkdirSync(inside);
  if (!works('/usr/bin/tar', '-xf', archive, '-C', inside)) return false;
  const file = join(inside, 'raw', sum);
  if (!existsSync(file)) return false;
  return createHash('sha256').update(readFileSync(file)).digest('hex') === sum;
}

/** "Files and their text" in Lumen's settings, with a real press on "Save". */
async function archive() {
  const place = join(homedir(), 'Downloads');
  const file = join(place, 'lumen-research.tar');
  const held = join(support, 'Unsaved downloads');
  const holding = () => (existsSync(held) ? filesIn(held) : []);
  mkdirSync(place, { recursive: true });
  if (existsSync(file)) throw new Error('There is an archive already');

  const started = await Started.open();
  const session = await started.lumen();
  const made = await call(session, 'POST', 'collections', {
    name: 'Papers',
    fields: [{ key: 'title', label: 'Title', type: 'text' }],
  });
  const bytes = randomBytes(3_000_000);
  const sum = createHash('sha256').update(bytes).digest('hex');
  const kept = await call(session, 'POST', 'data/raw', {
    collectionId: made.value?.id,
    source: 'file',
    name: 'made-up.mp3',
    value: bytes.toString('base64'),
  });
  check('archive 1', kept.value?.input?.hash === sum, `${kept.status}`);

  check('archive 2', started.shows('^(Explorer|Datasets|Open menu)$', 30));
  check('archive 3', started.press('^Settings$'));
  check('archive 4', started.press('^Data$'));
  check('archive 5', started.press('^More$'));
  check('archive 6', started.shows('^Files and their text$'));
  check('archive 7', started.press('^Download$'));
  // The app holds the whole of it before anybody has chosen a place.
  const whole = await until(20, () =>
    holding().find((path) => statSync(path).size > bytes.length)
  );
  await sleep(2000);
  const copy = join(folder, 'held.tar');
  if (whole) copyFileSync(whole, copy);
  check('archive 8', Boolean(whole) && holds(copy, sum, 'held'));
  check('save 1', whole !== null && !existsSync(file));
  run(hands, 'key', RETURN);
  check('save 2', Boolean(await until(10, () => existsSync(file))));
  check('save 3', existsSync(file) && holds(file, sum, 'saved'));
  check('save 4', Boolean(await until(5, () => holding().length === 0)));
  await started.quit();
  check('quit 3', Boolean(await until(GONE_SECONDS, nobodyOfLumen)));
}

/** Presses the red button of the first window. */
const CLOSER = `
import ApplicationServices
let app = AXUIElementCreateApplication(pid_t(CommandLine.arguments[1])!)
var windows: CFTypeRef?
AXUIElementCopyAttributeValue(app, "AXWindows" as CFString, &windows)
guard let window = (windows as? [AXUIElement])?.first else { exit(1) }
var button: CFTypeRef?
AXUIElementCopyAttributeValue(window, "AXCloseButton" as CFString, &button)
guard let button else { exit(1) }
exit(AXUIElementPerformAction(button as! AXUIElement, "AXPress" as CFString) == .success ? 0 : 1)
`;

async function main() {
  mkdirSync(folder);
  const source = join(import.meta.dirname, 'hands.swift');
  run('swiftc', '-O', source, '-o', hands);
  writeFileSync(`${closer}.swift`, CLOSER);
  run('swiftc', '-O', `${closer}.swift`, '-o', closer);
  if (!works(hands, 'trusted')) throw new Error('This Mac lets nobody press');
  if (isArchive) return archive();
  if (existsSync(data)) throw new Error('There is a Lumen on this Mac');
  // It may still be there from an earlier question.
  works('sudo', 'killall', 'SecurityAgent');
  newKeychain();
  if (isOrders) await manyOrders();
  else {
    await secondUse(await firstUse());
    await unusualStarts();
  }
  check('app 1', works('codesign', '--verify', '--deep', '--strict', app));
}

// An error names commands, files and what they said. The log gets its line.
const stopped = new Promise((_, reject) => {
  process.on('uncaughtException', reject);
  setTimeout(reject, MINUTES * 60_000, new Error('This took too long'));
});
const begun = Date.now();
await Promise.race([main(), stopped]).then(
  () => check('end', true, `${Math.round((Date.now() - begun) / 1000)} s`),
  (error) => {
    const line = /lumen-check\.mjs:(\d+)/u.exec(error?.stack ?? '')?.[1];
    check('end', false, `after ${last}, line ${line ?? 'unknown'}`);
  }
);
process.exit(failed ? 1 : 0);
