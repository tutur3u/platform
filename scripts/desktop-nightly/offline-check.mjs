// Usage: offline-check.mjs APP NEW_FOLDER, on a hosted Mac only.
// Uses the signed app as a person does, without an account, in two states.
// Its first start is on a Mac that is connected and gets no answer from
// anywhere. Its second start is on a Mac without a connection, where it has to
// say so soon. In the first state the log says after how many seconds it does.
// Every entry is made up. The log is
// public: it gets the short name of each check, PASS or FAIL, and for some a
// fixed word. NEW_FOLDER/shown keeps pictures of the made-up entries and the
// names of the computers that this Mac looked for meanwhile.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA_NAME, PRODUCT } from './app-info.mjs';
import {
  addFile,
  editRecord,
  findsByWords,
  hasEdit,
  hasFile,
  saysOffline,
} from './lumen-offline.mjs';
import { addRecord, answersFromIt, call } from './lumen-use.mjs';
import { isForUpdates, othersOfOurs, websiteFiles } from './names.mjs';

// Only the two variables together stand for a hosted machine.
if (
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'darwin'
)
  throw new Error('This check turns the network off: hosted Macs only');
const [app, folder] = process.argv.slice(2).map((path) => resolve(path));
if (!folder) throw new Error('An app and a folder are needed');
process.umask(0o077);

const support = join(homedir(), 'Library/Application Support', DATA_NAME);
const lumenData = join(support, 'Lumen/data');
const program = join(app, 'Contents/MacOS', PRODUCT);
const shown = join(folder, 'shown');
const hands = join(folder, 'hands');
const rules = join(folder, 'rules');
/** Of the keychain that is made up for this run. */
const PASSWORD = 'made-up';
const TASK = 'Buy rice';
const EVENT = 'Cook for friends';
const RETURN = '36';
const SITE = 'https://example.com/';
const LIMITS = { encoding: 'utf8', killSignal: 'SIGKILL', timeout: 90_000 };
const MINUTES = 12;
/** Each time the network comes back by itself, or no result could leave. */
const OFF_SECONDS = 270;
/** This Mac may still talk to itself, and every other packet is refused. */
const RULES = 'set skip on lo0\nblock return log all\n';

/** How long a person waits for a message without a connection. */
const SOON = { sign: 30, lumen: 25 };
/** Without an answer it may take longer. A cloud model has two minutes. */
const LATE = { sign: 180, lumen: 150 };
/** The app gives up its look for an update after 30 seconds. */
const UPDATE_MS = 35_000;

/** What a command says stays out of the log, also when it fails. */
const run = (command, ...args) =>
  execFileSync(command, args, { ...LIMITS, stdio: 'pipe' });
const works = (command, ...args) =>
  spawnSync(command, args, { ...LIMITS, stdio: 'ignore' }).status === 0;
/** If it can't start, a later check fails, and the log gets no error. */
const begin = (command, args, options) =>
  spawn(command, args, options).on('error', () => {});

let failed = 0;
let last = 'the start';
/** The word is a number or a fixed code, never a path or an entry. */
function check(name, passed, word = '') {
  const more = /^[\w ,.-]{1,60}$/u.test(word) ? ` (${word})` : '';
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${more}`);
  last = name;
  if (!passed) failed += 1;
}
const picture = (name) =>
  works('screencapture', '-x', join(shown, `${name}.png`));

async function until(seconds, probe) {
  const end = Date.now() + seconds * 1000;
  do {
    const value = await probe();
    if (value) return value;
    await sleep(200);
  } while (Date.now() < end);
  return null;
}
const reaches = (url) =>
  fetch(url, { signal: AbortSignal.timeout(5000) }).then(
    () => true,
    () => false
  );

/** Processes by the start of their line: the program's path, then arguments. */
const processesOf = (start) =>
  run('/bin/ps', '-axww', '-o', 'pid=,args=')
    .split('\n')
    .map((line) => line.trim().match(/^(\d+) +(.*)$/u))
    .filter((parts) => parts?.[2].startsWith(start))
    .map(([, pid]) => Number(pid));

/** One start of the app, without the variables of this test. */
class Started {
  constructor(pid) {
    this.pid = pid;
  }
  static async open() {
    const { HOME, PATH, TMPDIR, USER } = process.env;
    execFileSync('open', ['-a', app], {
      ...LIMITS,
      env: { HOME, PATH, TMPDIR, USER },
      stdio: 'pipe',
    });
    const pid = await until(20, () => processesOf(program)[0]);
    if (!pid) throw new Error('The app did not start');
    return new Started(pid);
  }
  #use = (...args) => works(hands, String(this.pid), ...args);
  shows = (pattern, seconds = 10) =>
    this.#use('wait', String(seconds), pattern);
  /** Of words that leave the page or the window with what they belong to. */
  async gone(pattern) {
    return Boolean(await until(10, () => !this.shows(pattern, 0)));
  }
  press = (pattern, ...place) => this.#use('press', pattern, ...place);
  click = (pattern) => this.#use('click', pattern, 'left');
  go = (name) => this.#use('menu', 'Go', name);
  async quit() {
    process.kill(this.pid, 'SIGTERM');
    if (await until(15, () => !processesOf(program).includes(this.pid))) return;
    process.kill(this.pid, 'SIGKILL');
    throw new Error('The app did not quit');
  }
}

/** What the running engine wrote into its folder, once it answers. */
async function sessionNow() {
  try {
    const { port, open } = JSON.parse(
      readFileSync(join(lumenData, 'lumen.pid'), 'utf8')
    );
    if (open !== false) return null;
    const secret = readFileSync(join(lumenData, 'session-token'), 'utf8');
    const session = {
      origin: `http://127.0.0.1:${port}`,
      secret: secret.trim(),
    };
    return (await call(session, 'GET', 'meta')).status === 200 ? session : null;
  } catch {
    return null;
  }
}
async function openLumen(started) {
  if (!started.go('Lumen')) throw new Error('Lumen is not in the menu');
  const session = await until(60, sessionNow);
  if (!session) throw new Error('The engine does not answer');
  return session;
}

/** The first keychain in the list is where the app and the engine save. */
function newKeychain() {
  const path = join(homedir(), 'Library/Keychains/offline-check.keychain-db');
  run('security', 'create-keychain', '-p', PASSWORD, path);
  run('security', 'unlock-keychain', '-p', PASSWORD, path);
  run('security', 'set-keychain-settings', path);
  run('security', 'list-keychains', '-d', 'user', '-s', path);
  run('security', 'default-keychain', '-d', 'user', '-s', path);
}

/** Refused packets, with the names that were looked up in them. */
let refused = '';
const LOOK_UP = /(?<=\b(?:A|AAAA|HTTPS|Type65)\? )\S+(?=\.)/gu;
const names = (from = 0) => [
  ...new Set(refused.slice(from).match(LOOK_UP) ?? []),
];

/** The Mac stays connected, and nothing answers. */
async function answersOff() {
  works('sudo', 'ifconfig', 'pflog0', 'create');
  const seen = begin('sudo', ['tcpdump', '-i', 'pflog0', '-n', '-l'], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  seen.stdout.on('data', (chunk) => {
    refused += chunk;
  });
  begin('sudo', ['sh', '-c', `sleep ${OFF_SECONDS}; pfctl -d`], {
    detached: true,
    stdio: 'ignore',
  }).unref();
  writeFileSync(rules, RULES);
  works('sudo', 'pfctl', '-e');
  run('sudo', 'pfctl', '-F', 'all', '-f', rules);
  // A name that is still remembered would not be looked up again.
  run('sudo', 'dscacheutil', '-flushcache');
  run('sudo', 'killall', '-HUP', 'mDNSResponder');
  if (await reaches(SITE)) throw new Error('The network is still on');
}

const ENABLE = ['networksetup', '-setnetworkserviceenabled'];
/** Those that were on before. */
let services = [];
/** As in the system's settings: no address and no way out. */
async function connectionOff() {
  const [, ...lines] = run('networksetup', '-listallnetworkservices')
    .trim()
    .split('\n');
  services = lines.filter((line) => !line.startsWith('*'));
  const back = `sleep ${OFF_SECONDS}; for one; do ${ENABLE.join(' ')} "$one" on; done`;
  begin('sudo', ['sh', '-c', back, 'sh', ...services], {
    detached: true,
    stdio: 'ignore',
  }).unref();
  for (const service of services) run('sudo', ...ENABLE, service, 'off');
  const isOff = () => !/^default\b/mu.test(run('netstat', '-rn', '-f', 'inet'));
  if (!(await until(20, isOff)) || (await reaches(SITE)))
    throw new Error('The connection is still on');
}
function networkOn() {
  for (const service of services) works('sudo', ...ENABLE, service, 'on');
  works('sudo', 'pfctl', '-d');
}
/** With a network, it would send a made-up key to another company. */
function stopApp() {
  for (const pid of processesOf(join(app, 'Contents')))
    works('kill', '-KILL', String(pid));
}

/** Home has a field with the same name, so Tasks has to be there first. */
async function toTasks(started) {
  const isThere =
    started.go('Tasks') &&
    started.shows('^New list$', 30) &&
    (await started.gone('^Nothing planned today'));
  await sleep(500);
  return isThere;
}
async function toHome(started) {
  const isThere =
    started.go('This Mac') &&
    started.shows('^Nothing planned today') &&
    (await started.gone('^New list$')) &&
    (await started.gone(LUMEN));
  await sleep(500);
  return isThere;
}
/** Words of Lumen's page, which leaves the window with it. */
const LUMEN = '^(Explorer|Datasets|Open menu)$';

async function addTask(started) {
  check('tasks 1', await toTasks(started));
  check('task field', started.click('^Add a task$'));
  run(hands, 'type', TASK);
  check('task typed', started.shows(`^${TASK}$`, 5));
  run(hands, 'key', RETURN);
  // It is still there after the next start, or `task 2` fails.
  const isAdded = started.shows(`^${TASK}$`);
  check('task 1', isAdded);
  picture('3-task');
  // What follows needs an entry, so it would fail for this reason only.
  if (!isAdded) throw new Error('There is no task');
}

/** Last of all, because Home then has something planned for today. */
async function addEvent(started) {
  check('calendar 1', started.go('Calendar') && started.shows('^Week$'));
  check('calendar 2', started.press('^New event$'));
  check('calendar 3', started.shows('^Add event$'));
  await sleep(500);
  run(hands, 'type', EVENT);
  check('calendar 4', started.press('^Add event$'));
  // It is saved when the form is gone and the calendar still shows it.
  const isSaved = await started.gone('^Add event$');
  check('calendar 5', isSaved && started.shows(EVENT));
  picture('8-calendar');
}

/**
 * Something is saved, so the app first says that it stays on this Mac. `begun`
 * runs when both buttons are pressed, and gets what was refused until then.
 */
async function signIn(started, state, limit, begun = async () => {}) {
  check(`${state} home`, await toHome(started));
  check(`${state} sign-in bar`, started.press('^Sign in$', 'bar'));
  const pressed = refused.length;
  check(`${state} sign-in continue`, started.press('^Continue to sign-in$'));
  const since = Date.now();
  const seconds = () => Math.round((Date.now() - since) / 1000);
  await begun(pressed);
  const due = [2, 12];
  let isSaid = false;
  while (!isSaid && seconds() < limit) {
    if (seconds() >= due[0]) {
      due.shift();
      picture(`${state}-sign-in-${seconds()}s`);
    }
    isSaid = started.shows('can’t be reached', 1);
    // Lumen's answers arrive in between.
    await sleep(50);
  }
  const word = `${isSaid ? 'after' : 'not in'} ${seconds()} s`;
  check(`${state} sign-in message`, isSaid && seconds() <= limit, word);
  await sleep(500);
  picture(`${state}-sign-in-end`);
}

function checkLumen(state, answers) {
  for (const { name, passed, code } of answers)
    check(`${state} ${name}`, passed, code);
}

/** Connected, and nothing answers. */
async function firstUse() {
  const from = refused.length;
  const started = await Started.open();
  check('start 1', started.shows('^Use without an account$', 30));
  const opened = Date.now();
  check('start 2', started.shows('^Sign in$'));
  picture('1-first-page');
  started.press('^Start on this Mac$');
  check('start 3', started.shows('^Nothing planned today'));
  // It is there behind the first page already, a moment before it comes.
  await sleep(1500);
  picture('2-home');
  await addTask(started);

  const session = await openLumen(started);
  check('lumen 1', started.shows(LUMEN, 30));
  picture('4-lumen');
  const { list, code } = await addRecord(session);
  check('record 1', list !== null, code);
  const added = await addFile(session);
  check('file 1', Boolean(added.file), added.code);
  const edited = await editRecord(session, list);
  check('record 2', edited.passed, edited.code);
  const found = await findsByWords(session);
  check('search 1', found.passed, found.code);
  picture('5-lumen-used');
  // Until here only the look for an update may have asked for a name of ours.
  check('network 1', othersOfOurs(names(from)).length === 0);
  // It has the same name as the website, so it has to be over first. A second
  // request to that name before now would not be noticed.
  await sleep(opened + UPDATE_MS - Date.now());
  // Little can be kept without an answer. The planner's check shows more.
  check('website 1', websiteFiles(support) === 0);

  let lumen;
  await signIn(started, 'unanswered', LATE.sign, async (pressed) => {
    // By now this should come from the press. It also shows that names are seen.
    const isSeen = await until(10, () => names(pressed).some(isForUpdates));
    check('network 2', Boolean(isSeen));
    if (await reaches(SITE)) throw new Error('The network came back early');
    lumen = saysOffline(session, LATE.lumen);
  });
  checkLumen('unanswered', await lumen);
  check('lumen 2', Boolean(await sessionNow()));
  check('unanswered back', await toHome(started));
  await started.quit();
  if (await reaches(SITE)) throw new Error('The network came back early');
  return { list, file: added.file };
}

/** Without a connection. */
async function secondUse({ list, file }) {
  const started = await Started.open();
  // The app hears the menu only once it knows whether somebody is signed in.
  check('home 2', started.shows('^Nothing planned today', 30));
  check('tasks 2', await toTasks(started));
  check('task 2', started.shows(`^${TASK}$`));
  const session = await openLumen(started);
  check('lumen 3', started.shows(LUMEN, 30));
  check('record 3', await hasEdit(session, list));
  check('file 2', await hasFile(session, file));
  const found = await findsByWords(session);
  check('search 2', found.passed, found.code);
  // The model has to hear of a record with the words that it knows.
  check('record 4', (await addRecord(session)).list !== null);
  const answer = await answersFromIt(session);
  check('answer 1', answer.passed, answer.code);
  if (await reaches(SITE)) throw new Error('The network came back early');
  checkLumen('offline', await saysOffline(session, SOON.lumen));
  check('lumen 4', Boolean(await sessionNow()));

  await signIn(started, 'offline', SOON.sign);
  check('offline back', await toHome(started));
  check('tasks 3', await toTasks(started));
  check('task 3', started.shows(`^${TASK}$`));
  picture('7-back');
  await addEvent(started);
  await started.quit();
}

async function main() {
  mkdirSync(shown, { recursive: true });
  const source = join(import.meta.dirname, 'hands.swift');
  run('swiftc', '-O', source, '-o', hands);
  if (!works(hands, 'trusted')) throw new Error('This Mac lets nobody press');
  if (existsSync(support)) throw new Error('The app was here before');
  if (!(await reaches(SITE))) throw new Error('The network was never on');
  newKeychain();
  await answersOff();
  check('network unanswered', true);
  const saved = await firstUse();
  stopApp();
  networkOn();
  if (!(await until(90, () => reaches(SITE))))
    throw new Error('The network did not come back');
  // The hosted Mac has to tell GitHub that it is still there.
  await sleep(45_000);
  await connectionOff();
  check('network off', true);
  await secondUse(saved);
  check('network 3', !(await reaches(SITE)));
}

// An error names commands, files and what they said. The log gets its line.
const stopped = new Promise((_, reject) => {
  process.on('uncaughtException', reject);
  setTimeout(reject, MINUTES * 60_000, new Error('This took too long'));
});
await Promise.race([main(), stopped]).then(
  () => check('end', true),
  (error) => {
    picture('end');
    const line = /offline-check\.mjs:(\d+)/u.exec(error?.stack ?? '')?.[1];
    check('end', false, `after ${last}, line ${line ?? 'unknown'}`);
  }
);
stopApp();
networkOn();
works('sudo', 'pkill', '-x', 'tcpdump');
writeFileSync(join(shown, 'names.txt'), `${names().join('\n')}\n`);
check('network on', Boolean(await until(90, () => reaches(SITE))));
process.exit(failed ? 1 : 0);
