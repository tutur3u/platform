// What the parts of this check share on GitHub's Mac: commands, the app, the
// network and the made-up keychain. Nothing here writes into the public log.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { APP } from '../../lumen-packs/desktop.mjs';
import { DATA_NAME, PRODUCT } from '../verify/app-info.mjs';
import { judgeOff, wayBack } from './offline.mjs';
import { tileWords } from './steps.mjs';
import { NOT_TESTED, RED, Stop } from './words.mjs';

const E = process.env;
// It installs an app, turns the network off and deletes the app's data.
if (
  E.GITHUB_ACTIONS !== 'true' ||
  E.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'darwin'
)
  throw new Error('Hosted Macs only');
process.umask(0o077);

const temp = realpathSync(E.RUNNER_TEMP);
const root = join(temp, 'signed-use');
export const PATHS = {
  root,
  cipher: join(root, 'app.zip.age'),
  zip: join(root, 'app.zip'),
  opened: join(root, 'opened'),
  /** Pictures and details. They leave this Mac only in the locked file. */
  shown: join(root, 'shown'),
  services: join(root, 'services.json'),
  /** The way back writes this once it waits. */
  waits: join(root, 'waits'),
  /** And this ends its waiting. */
  over: join(root, 'waits-over'),
  chains: join(root, 'chains.json'),
  hands: join(root, 'hands'),
  word: join(temp, 'signed-use-word'),
  tar: join(root, 'shown.tar'),
  sealed: join(temp, 'signed-use.tar.age'),
  age: join(temp, 'age/age'),
  keychain: join(homedir(), 'Library/Keychains/signed-use.keychain-db'),
};
const support = join(homedir(), 'Library/Application Support');
const place = (name, data) => ({
  name,
  app: join('/Applications', `${name}.app`),
  program: join('/Applications', `${name}.app`, 'Contents/MacOS', name),
  data: join(support, data),
});
export const CANARY = place(PRODUCT, DATA_NAME);
export const PUBLIC = place(APP.name, APP.name);

/** No command gets a variable of the job, so none of them can see a secret. */
const { HOME, TMPDIR, USER } = E;
const env = {
  HOME,
  TMPDIR,
  USER,
  LANG: 'en_US.UTF-8',
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
};
const LIMITS = {
  encoding: 'utf8',
  env,
  killSignal: 'SIGKILL',
  timeout: 90_000,
};
export const run = (command, ...args) =>
  execFileSync(command, args, { ...LIMITS, stdio: 'pipe' });
export const runWith = (input, command, ...args) =>
  execFileSync(command, args, { ...LIMITS, input, stdio: 'pipe' });
export const works = (command, ...args) =>
  spawnSync(command, args, { ...LIMITS, stdio: 'ignore' }).status === 0;

/** Only `there is no such file` means no. Every other failure is an error. */
export function isThere(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

/** For the locked file only. */
export function note(line) {
  mkdirSync(PATHS.shown, { recursive: true });
  appendFileSync(join(PATHS.shown, 'details.txt'), `${line}\n`);
}
let pictures = 0;
const PNG = '89504e470d0a1a0a';
/** Every picture is a part of the result, so a missing one stops the test. */
export function picture(name) {
  mkdirSync(PATHS.shown, { recursive: true });
  pictures += 1;
  const number = String(pictures).padStart(2, '0');
  const path = join(PATHS.shown, `${number}-${name}.png`);
  works('screencapture', '-x', path);
  const start = isThere(path) ? readFileSync(path).subarray(0, 8) : '';
  if (start.toString('hex') !== PNG)
    throw new Stop(NOT_TESTED, 'There is no picture');
}
/** Where something is wrong already, and that must not be replaced. */
function pictureIfPossible(name) {
  try {
    picture(name);
  } catch {
    // The result is not green anyway.
  }
}

export async function until(seconds, probe) {
  const end = Date.now() + seconds * 1000;
  do {
    const value = await probe();
    if (value) return value;
    await sleep(200);
  } while (Date.now() < end);
  return null;
}
export const reaches = () =>
  fetch('https://example.com/', {
    method: 'HEAD',
    signal: AbortSignal.timeout(5000),
  }).then(
    () => true,
    () => false
  );

function processesOf(start) {
  const all = run('ps', '-axww', '-o', 'pid=,args=')
    .split('\n')
    .map((line) => line.trim().match(/^(\d+) +(.*)$/u))
    .filter(Boolean);
  // A list without this program itself was not read as a whole.
  if (!all.some(([, pid]) => Number(pid) === process.pid))
    throw new Stop(NOT_TESTED, 'The processes could not be read');
  return all
    .filter(([, , args]) => args.startsWith(start))
    .map(([, pid]) => Number(pid));
}
const ofApps = () =>
  [CANARY, PUBLIC].flatMap(({ app }) => processesOf(join(app, 'Contents')));
/** Fails unless nothing of the app is left. */
export async function stopApps() {
  const areGone = await until(15, () => {
    const pids = ofApps().map(String);
    if (pids.length) works('sudo', 'kill', '-KILL', ...pids);
    return !ofApps().length;
  });
  if (!areGone) throw new Error('The app is still running');
}

/** Questions of macOS itself, as `name:pid`. */
export function prompts() {
  const { status, stdout } = spawnSync(PATHS.hands, ['prompts'], LIMITS);
  if (status !== 0) throw new Stop(NOT_TESTED, 'The screen cannot be read');
  return stdout.trim().split('\n').filter(Boolean);
}
export function assertNoPrompt(word = RED) {
  const found = prompts();
  if (!found.length) return;
  pictureIfPossible('question-of-macos');
  throw new Stop(word, `macOS asks something: ${found.join()}`);
}

/** Before the first start: this Mac never had the app, and we may press. */
export function assertFresh(target) {
  if (!works(PATHS.hands, 'trusted'))
    throw new Stop(NOT_TESTED, 'This Mac lets nobody press');
  for (const path of [target.app, target.data])
    if (isThere(path)) throw new Stop(NOT_TESTED, 'The app was here before');
  assertNoPrompt(NOT_TESTED);
}

/** One start of the app, as by a double click: no switch and no variable. */
export class Started {
  constructor(target, pid) {
    this.target = target;
    this.pid = pid;
  }
  static async open(target) {
    works('open', '-a', target.app);
    const pid = await until(30, () => processesOf(target.program)[0]);
    if (!pid) throw new Stop(RED, 'The app did not start');
    return new Started(target, pid);
  }
  isRunning = () => processesOf(this.target.program).includes(this.pid);
  hands = (...args) => works(PATHS.hands, String(this.pid), ...args);
  shows = (pattern, seconds = 15) =>
    this.hands('wait', String(seconds), pattern);
  /**
   * `there` is on the page and `gone` is not, both in one look at the whole
   * page. If any part of it could not be read, that says nothing.
   */
  hasOnly(there, gone) {
    const all = [String(this.pid), 'only', '15', there, gone];
    const { status, stdout } = spawnSync(PATHS.hands, all, LIMITS);
    if (status === 0 && stdout.trim() === 'only') return true;
    if (status === 3 && stdout.trim() === 'both') return false;
    throw new Stop(NOT_TESTED, 'The page could not be read as a whole');
  }
  /** What it said, or null when it could not be done. */
  asked(...args) {
    return this.askedWithin(LIMITS.timeout, ...args);
  }
  askedWithin(timeout, ...args) {
    const all = [String(this.pid), ...args];
    const { status, stdout } = spawnSync(PATHS.hands, all, {
      ...LIMITS,
      timeout,
    });
    return status === 0 ? stdout.trim() : null;
  }
  /** How it ended and what it said, for a word whose refusal says more. */
  told(...args) {
    const all = [String(this.pid), ...args];
    const { status, stdout } = spawnSync(PATHS.hands, all, LIMITS);
    return { status, said: stdout?.trim() || 'no answer' };
  }
  async firstPage() {
    if (!this.shows('^Start on this Mac$', 60))
      throw new Stop(RED, 'The first page did not come');
    picture('first-page');
    if (!this.hands('press', '^Start on this Mac$'))
      throw new Stop(NOT_TESTED, 'The first page could not be pressed');
    await this.home();
  }
  async home() {
    if (!this.shows('^Nothing planned today', 60))
      throw new Stop(RED, 'Home did not come');
    // It is there behind the page before, a moment before it comes.
    await sleep(1500);
    // A generic Close on Home can belong to an unrelated dialog.
    if (
      this.shows('^AI models and keys$', 0) &&
      !this.hands('press', '^Close$')
    )
      throw new Stop(NOT_TESTED, 'Could not leave Settings');
    picture('home');
    assertNoPrompt();
  }
  /**
   * Finds an app on the page of all apps and clicks its tile. The app opens one
   * only after a key or a press of the mouse that it saw itself, so pressing
   * through accessibility leaves the page as it is.
   */
  async openApp(name) {
    const could = (isDone, what) => {
      if (!isDone) throw new Stop(NOT_TESTED, what);
    };
    could(this.hands('menu', 'Go', 'Apps'), 'Go > Apps');
    await sleep(1000);
    could(this.hands('click', '^Find an app$'), 'click Find an app');
    could(this.hands('front'), 'The app is not in front');
    run(PATHS.hands, 'type', name);
    await sleep(1000);
    could(this.hands('click', tileWords(name)), `click ${tileWords(name)}`);
  }
  /** Command-Q, as a person quits. */
  async quit() {
    if (!this.hands('front')) throw new Stop(NOT_TESTED, 'Not in front');
    run(PATHS.hands, 'key', '12', 'cmd');
    await this.assertGone();
  }
  async assertGone() {
    if (await until(15, () => !this.isRunning())) return;
    pictureIfPossible('does-not-quit');
    throw new Stop(RED, 'The app did not quit');
  }
}

/** The app saves its key here, and never in a keychain of a person. */
export function newKeychain() {
  const old = (what) =>
    [...run('security', what, '-d', 'user').matchAll(/"([^"]+)"/gu)].map(
      ([, path]) => path
    );
  const chains = {
    list: old('list-keychains'),
    first: old('default-keychain'),
  };
  if (!chains.list.length || chains.first.length !== 1)
    throw new Stop(NOT_TESTED, 'The keychains could not be read');
  writeFileSync(PATHS.chains, JSON.stringify(chains));
  const path = PATHS.keychain;
  run('security', 'create-keychain', '-p', 'made-up', path);
  run('security', 'unlock-keychain', '-p', 'made-up', path);
  run('security', 'set-keychain-settings', path);
  run('security', 'list-keychains', '-d', 'user', '-s', path);
  run('security', 'default-keychain', '-d', 'user', '-s', path);
}
export function removeKeychain() {
  if (isThere(PATHS.chains)) {
    const { list, first } = JSON.parse(readFileSync(PATHS.chains, 'utf8'));
    run('security', 'list-keychains', '-d', 'user', '-s', ...list);
    run('security', 'default-keychain', '-d', 'user', '-s', ...first);
  }
  if (isThere(PATHS.keychain))
    run('security', 'delete-keychain', PATHS.keychain);
}

const ENABLE = ['networksetup', '-setnetworkserviceenabled'];
/** Every app of ours on this Mac, so never where a person works. */
const END_APP = "/usr/bin/pkill -KILL -f '^/Applications/Tuturuuu'";
/** By a clock that nobody can set. */
let offSince = Number.NaN;
const judgeNow = async () => {
  const isReached = await reaches();
  return judgeOff({
    isReached,
    // After the request, which can take a while.
    path: run(PATHS.hands, 'path').trim(),
    tables: {
      inet: run('netstat', '-rn', '-f', 'inet'),
      inet6: run('netstat', '-rn', '-f', 'inet6'),
    },
    seconds: (performance.now() - offSince) / 1000,
  });
};
export async function assertOff() {
  const state = await judgeNow();
  if (state === 'late')
    throw new Stop(NOT_TESTED, 'The network may be back by now');
  if (state === 'on') throw new Stop(RED, 'The network was on');
  if (state !== 'off')
    throw new Stop(NOT_TESTED, 'It is unclear if the network is off');
}

export async function connectionOff() {
  if (!(await reaches()))
    throw new Stop(NOT_TESTED, 'The network was never on');
  const [, ...lines] = run('networksetup', '-listallnetworkservices')
    .trim()
    .split('\n');
  const services = lines.filter((line) => !line.startsWith('*'));
  writeFileSync(PATHS.services, JSON.stringify(services));
  // The way back waits on its own before anything is switched off. If it cannot
  // end the app, the network comes back anyway. That is no proof, so nothing
  // from then on counts, and the step after this one has to find the app gone.
  const back = wayBack({ endApp: END_APP, enable: ENABLE.join(' ') });
  for (const path of [PATHS.waits, PATHS.over]) rmSync(path, { force: true });
  offSince = performance.now();
  const waiting = spawn('sudo', ['sh', '-c', back, PATHS.waits, ...services], {
    detached: true,
    env,
    stdio: 'ignore',
  }).on('error', () => {});
  waiting.unref();
  const isWaiting = await until(10, () => isThere(PATHS.waits));
  if (!isWaiting || waiting.exitCode !== null || waiting.signalCode !== null)
    throw new Stop(NOT_TESTED, 'Nothing would bring the network back');
  for (const service of services) run('sudo', ...ENABLE, service, 'off');
  if (!(await until(20, async () => (await judgeNow()) === 'off')))
    throw new Stop(NOT_TESTED, 'The network is still on');
  return waiting;
}
/** Only once the app is gone. From here on `assertOff` finds it too late. */
export function letNetworkBack() {
  offSince = Number.NaN;
  writeFileSync(PATHS.over, '');
}
export async function connectionOn() {
  if (isThere(PATHS.services))
    for (const service of JSON.parse(readFileSync(PATHS.services, 'utf8')))
      works('sudo', ...ENABLE, service, 'on');
  return Boolean(await until(90, reaches));
}
/** The hosted Mac has to tell GitHub that it is still there. */
export async function networkReturned() {
  if (!(await connectionOn())) return false;
  await sleep(45_000);
  return true;
}

/**
 * Runs one step. The log is public: it gets PASS, FAIL or NOT TESTED and the
 * name of the step. What went wrong is in the locked file. The steps that hold
 * a secret are `isSecret`: they keep a sentence of ours and nothing else.
 */
export async function step(name, action, { isSecret = false } = {}) {
  try {
    await action();
    console.log(`PASS ${name}`);
  } catch (error) {
    const word = error instanceof Stop ? error.word : NOT_TESTED;
    writeFileSync(PATHS.word, word);
    try {
      if (isSecret) {
        const code = error instanceof Stop ? error.message : 'unexpected';
        note(`${name}: ${word}: ${code}`);
      } else {
        note(`${name}: ${word}: ${error?.stack ?? error}`);
        if (isThere(PATHS.hands)) pictureIfPossible('end');
      }
    } catch {
      // The word is written, and nothing else may reach the log.
    }
    console.log(`${word === RED ? 'FAIL' : word} ${name}`);
    process.exit(1);
  }
}
