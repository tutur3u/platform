// Usage: offline-check.mjs APP NEW_FOLDER, on a hosted Mac only.
// Starts the signed app for the first time with the network off, without an
// account, and uses it as a person does. Every entry is made up. The log is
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
const RETURN = '36';
const SITE = 'https://example.com/';
const LIMITS = { encoding: 'utf8', killSignal: 'SIGKILL', timeout: 90_000 };
const MINUTES = 7;
/** The network comes back by itself, or the results could never leave. */
const OFF_SECONDS = 270;
/** This Mac may still talk to itself, and every other packet is refused. */
const RULES = 'set skip on lo0\nblock return log all\n';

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
  press = (pattern) => this.#use('press', pattern);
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
const isOurs = (name) => /(^|\.)tuturuuu\.com$/u.test(name);

async function networkOff() {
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
function networkOn() {
  works('sudo', 'pfctl', '-d');
  works('sudo', 'pkill', '-x', 'tcpdump');
}

async function addTask(started) {
  started.go('Tasks');
  started.click('^Add a task$');
  run(hands, 'type', TASK);
  run(hands, 'key', RETURN);
  return started.shows(`^${TASK}$`);
}

async function firstUse() {
  const from = refused.length;
  const started = await Started.open();
  check('start 1', started.shows('^Use without an account$', 30));
  check('start 2', started.shows('^Sign in$'));
  picture('1-first-page');
  started.press('^Start on this Mac$');
  check('start 3', started.shows('^Nothing planned today'));
  picture('2-home');
  check('task 1', await addTask(started));
  picture('3-task');

  const session = await openLumen(started);
  check('lumen 1', started.shows('^(Explorer|Datasets|Open menu)$', 30));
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
  // Until here nobody asked for anything of the website.
  check('network 1', !names(from).some(isOurs));
  // With a network, this would send a made-up key to another company.
  if (await reaches(SITE)) throw new Error('The network came back too early');
  for (const { name, passed, code: said } of await saysOffline(session))
    check(`offline ${name}`, passed, said);
  check('lumen 2', Boolean(await sessionNow()));
  await started.quit();
  return { list, file: added.file };
}

async function secondUse({ list, file }) {
  const started = await Started.open();
  started.go('Tasks');
  check('task 2', started.shows(`^${TASK}$`, 30));
  const session = await openLumen(started);
  check('record 3', await hasEdit(session, list));
  check('file 2', await hasFile(session, file));
  const found = await findsByWords(session);
  check('search 2', found.passed, found.code);
  // The model has to hear of a record with the words that it knows.
  check('record 4', (await addRecord(session)).list !== null);
  const answer = await answersFromIt(session);
  check('answer 1', answer.passed, answer.code);

  const from = refused.length;
  started.go('This Mac');
  // Something is saved here, so the app first says that it stays here.
  const asked = started.press('^Sign in$');
  check('sign-in 1', asked && started.press('^Continue to sign-in$'));
  check('sign-in 2', started.shows('can’t be reached', 30));
  picture('6-sign-in');
  // This shows that the names above would have been seen.
  check('network 2', Boolean(await until(5, () => names(from).some(isOurs))));
  started.go('This Mac');
  check('sign-in 3', started.shows('^Nothing planned today'));
  started.go('Tasks');
  check('task 3', started.shows(`^${TASK}$`));
  picture('7-back');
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
  await networkOff();
  check('network off', true);
  await secondUse(await firstUse());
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
networkOn();
writeFileSync(join(shown, 'names.txt'), `${names().join('\n')}\n`);
check('network on', Boolean(await until(90, () => reaches(SITE))));
process.exit(failed ? 1 : 0);
