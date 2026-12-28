// Usage: update-check.mjs OLD_ZIP OLD_SHA256 NEW_SHA256 NEW_FOLDER [public], on
// a hosted Mac only. With "public" the older app is the one that people have,
// otherwise the one from old-app.mjs. Installs it, uses it as a person does, and
// lets it update itself from the public address: once by quitting, once with
// "Restart Now". Both sums come from the runs that were allowed. Every entry is
// made up. The log is public: it gets the short name of each check, PASS or
// FAIL, and for some a number or a fixed word. NEW_FOLDER/shown keeps pictures.
import { stableInput } from './stable-input.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertInfo,
  DATA_NAME,
  IDENTIFIER,
  PRODUCT,
  readInfo,
  VERSION,
} from './app-info.mjs';
import {
  addProject,
  addRecord,
  call,
  hasRecord,
  keyPlace,
  longAnswer,
  readKey,
  saveKey,
  versionOf,
} from './lumen-use.mjs';
import { OLD_VERSION } from './old-app.mjs';
import { assertFeed } from './public-download.mjs';
import { describeFile, FEED_URL } from './release-files.mjs';
import { assertRequirement, assertSignatures, TEAM } from './signature.mjs';

// Only the two variables together stand for a hosted machine.
if (
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'darwin'
)
  throw new Error('This check changes the login keychain: hosted Macs only');
const [oldZip, oldSum, newSum, target, kind] = process.argv.slice(2);
if (!target) throw new Error('A zip, two sums and a new folder are needed');
process.umask(0o077);

const folder = resolve(target);
const shown = join(folder, 'shown');
const hands = join(folder, 'hands');
const wanted = join(folder, 'wanted');
const app = join('/Applications', `${PRODUCT}.app`);
const program = join(app, 'Contents/MacOS', PRODUCT);
const engineFile = join(app, 'Contents/Resources/lumen/lumen');
const support = join(homedir(), 'Library/Application Support', DATA_NAME);
const lumenData = join(support, 'Lumen/data');
/** Of a keychain and a key that are made up for this run. */
const PASSWORD = 'made-up';
const KEY = `sk-made-up-${randomUUID()}`;
const TASK = 'Buy rice';
/** Lumen's engine in the app of this checkout. */
const ENGINE = JSON.parse(
  readFileSync(stableInput('packaging/engine.json'), 'utf8')
).version;
/** The public version that people have, with the engine in it. */
const PUBLIC = { version: '1.0.0', engine: '0.7.0' };
const older =
  kind === 'public' ? PUBLIC : { version: OLD_VERSION, engine: ENGINE };
const LUMEN = '^(Explorer|Datasets|Open menu)$';
const QUESTION = '^An update is ready$';
const UPDATE_ITEM = [PRODUCT, 'Restart to Update'];
const REMINDER = ['File', 'Remind me to export'];
const RETURN = '36';
const LIMITS = { encoding: 'utf8', killSignal: 'SIGKILL', timeout: 120_000 };
const MINUTES = 24;

/** What a command says stays out of the log, also when it fails. */
const run = (command, ...args) =>
  execFileSync(command, args, { ...LIMITS, stdio: 'pipe' });
const works = (command, ...args) =>
  spawnSync(command, args, { ...LIMITS, stdio: 'ignore' }).status === 0;
/** For commands that also end with an error when they find nothing. */
function said(command, ...args) {
  const { error, stdout } = spawnSync(command, args, LIMITS);
  if (error) throw error;
  return stdout.trim();
}

let failed = 0;
let last = 'the start';
/** The word is a number or a fixed code, never a path or an entry. */
function check(name, passed, word = '') {
  const more = /^[\w ,.-]{1,60}$/u.test(word) ? ` (${word})` : '';
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${more}`);
  last = name;
  if (passed) return;
  failed += 1;
  picture(`fail-${failed}`);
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

/** Processes by the start of their line: the program's path, then arguments. */
const processesOf = (start) =>
  run('/bin/ps', '-axww', '-o', 'pid=,args=')
    .split('\n')
    .map((line) => line.trim().match(/^(\d+) +(.*)$/u))
    .filter((parts) => parts?.[2].startsWith(start))
    .map(([, pid, line]) => ({ pid: Number(pid), line }));
const versionNow = () => {
  try {
    return readInfo(app).CFBundleShortVersionString;
  } catch {
    // The installer is just putting the new one there.
    return '';
  }
};
/**
 * The part of macOS that installs, once per user and app. Its line stays there
 * afterwards, with a dash instead of the number of its process.
 */
const isInstalling = () =>
  said('launchctl', 'list')
    .split('\n')
    .some((line) => /^\d/u.test(line) && line.endsWith(`${IDENTIFIER}.ShipIt`));
/** The part of macOS that asks the person. Nobody answers here. */
const isAsking = () => said('pgrep', '-x', 'SecurityAgent') !== '';

/** One start of the app, by a person or by the installer. */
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
    const pid = await until(20, () => processesOf(program)[0]?.pid);
    if (!pid) throw new Error('The app did not start');
    return new Started(pid);
  }
  #use = (...args) => works(hands, String(this.pid), ...args);
  shows = (pattern, seconds = 10) =>
    this.#use('wait', String(seconds), pattern);
  async gone(pattern) {
    return Boolean(await until(10, () => !this.shows(pattern, 0)));
  }
  press = (pattern) => this.#use('press', pattern);
  click = (pattern) => this.#use('click', pattern, 'left');
  menu = (...names) => this.#use('menu', ...names);
  /** "marked", "plain" or that there is none. It waits ten seconds for it. */
  item = (...names) => said(hands, String(this.pid), 'item', ...names);
  get isRunning() {
    return processesOf(program).some(({ pid }) => pid === this.pid);
  }
  async lumen() {
    if (!this.menu('Go', 'Lumen')) throw new Error('Lumen is not in the menu');
    const session = await until(60, sessionNow);
    if (!session) throw new Error('The engine does not answer');
    return session;
  }
  /** Home has a field with the same name, so Tasks has to be there first. */
  async tasks() {
    const isThere =
      this.menu('Go', 'Tasks') &&
      this.shows('^New list$', 30) &&
      (await this.gone('^Nothing planned today'));
    await sleep(500);
    return isThere;
  }
  /** As somebody who used another program meanwhile. */
  async comesBack() {
    run('open', '-a', 'Finder');
    await sleep(1500);
    run('open', '-a', app);
    return this.shows(QUESTION, 20);
  }
  async quit() {
    process.kill(this.pid, 'SIGTERM');
    if (await until(20, () => !this.isRunning)) return;
    process.kill(this.pid, 'SIGKILL');
    throw new Error('The app did not quit');
  }
}

/** What the running engine wrote into its folder, once it answers. */
async function sessionNow() {
  try {
    const file = readFileSync(join(lumenData, 'lumen.pid'), 'utf8');
    const { port, open } = JSON.parse(file);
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

/** The first keychain in the list is where the app and the engine save. */
function newKeychain() {
  const path = join(homedir(), 'Library/Keychains/update-check.keychain-db');
  run('security', 'create-keychain', '-p', PASSWORD, path);
  run('security', 'unlock-keychain', '-p', PASSWORD, path);
  run('security', 'set-keychain-settings', path);
  run('security', 'list-keychains', '-d', 'user', '-s', path);
  run('security', 'default-keychain', '-d', 'user', '-s', path);
}

const ruleOf = (path) => said('codesign', '-d', '-r-', path);

/** The list and the file that every installed copy is led to. */
async function fetchNew() {
  const get = async (address) => {
    const answer = await fetch(address, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(300_000),
    });
    if (answer.status !== 200) throw new Error(`It answers ${answer.status}`);
    return answer;
  };
  const feed = await (await get(FEED_URL)).json();
  assertFeed(feed, VERSION, newSum);
  const zip = join(folder, 'new.zip');
  const { body } = await get(feed.releases[0].updateTo.url);
  await pipeline(Readable.fromWeb(body), createWriteStream(zip));
  check('list 1', (await describeFile(zip)).sha256 === newSum);
  run('ditto', '-x', '-k', zip, wanted);
}

/** macOS decides by this rule whether an update is ours. */
async function checkRule() {
  const rule = ruleOf(app);
  assertRequirement(rule, TEAM);
  const asked = `=${rule.replace(/^(?:# )?designated => /mu, '')}`;
  const fresh = join(wanted, `${PRODUCT}.app`);
  const verify = ['--verify', '--deep', '--strict', '-R', asked];
  check('rule 1', works('codesign', ...verify, fresh));
  const other = join(folder, 'other.app');
  run('ditto', fresh, other);
  run('codesign', '--force', '--deep', '-s', '-', other);
  check('rule 2', works('codesign', '--verify', '--deep', '--strict', other));
  check('rule 3', !works('codesign', ...verify, other));
  rmSync(other, { recursive: true });
}

async function installOld(name) {
  rmSync(app, { force: true, recursive: true });
  run('ditto', '-x', '-k', oldZip, '/Applications');
  assertInfo(readInfo(app), older.version);
  await assertSignatures(app, TEAM);
  check(name, works('spctl', '--assess', '--type', 'execute', app));
}

/** Everything here is there again after the update, or it was lost. */
async function fill(started) {
  // macOS can read the first page only a while after the start.
  const since = Date.now();
  const isThere = started.shows('^Start on this Mac$', 60);
  const seconds = ((Date.now() - since) / 1000).toFixed(1);
  check('start readable', isThere, `${seconds} s`);
  check('start 1', started.press('^Start on this Mac$'));
  check('start 2', started.shows('^Nothing planned today', 20));
  check('task 1', await started.tasks());
  check('task 2', started.click('^Add a task$'));
  run(hands, 'type', TASK);
  check('task 3', started.shows(`^${TASK}$`, 5));
  run(hands, 'key', RETURN);
  check('task 4', started.shows(`^${TASK}$`));
  check('setting 1', started.item(...REMINDER) === 'marked');
  check('setting 2', started.menu(...REMINDER));
  check('setting 3', started.item(...REMINDER) === 'plain');
  const session = await started.lumen();
  check('lumen 1', started.shows(LUMEN, 30));
  const { list, code } = await addRecord(session);
  check('record 1', list !== null, code);
  const version = await versionOf(session);
  check('engine 1', version === older.engine, version);
  const { project, code: made } = await addProject(session);
  check('project 1', project !== null, made);
  const second = await addRecord(session, project);
  check('project 2', second.list !== null, second.code);
  check('project 3', await hasRecord(session, second.list, project));
  // The first project doesn't have it, so it really is in the second one.
  check('project 4', !(await hasRecord(session, second.list)));
  const saved = await saveKey(session, KEY);
  check('key 1', saved === '200', saved);
  check('key 2', (await keyPlace(session)) === 'keychain');
  return { list, project, second: second.list };
}

async function hasAll(started, name, { list, project, second }) {
  check(`${name} version`, versionNow() === VERSION);
  // The app opens nothing of a person's after a start with anything more.
  const own = processesOf(program);
  check(`${name} process`, own.length === 1 && own[0].line === program);
  // It hears the menu only once it knows whether somebody is signed in.
  check(`${name} home`, started.shows('^Nothing planned today', 30));
  const isTask = (await started.tasks()) && started.shows(`^${TASK}$`);
  check(`${name} task`, isTask);
  check(`${name} setting`, started.item(...REMINDER) === 'plain');
  const session = await started.lumen();
  const isOwn = started.shows(LUMEN, 30);
  check(`${name} lumen`, isOwn && !started.shows('^Only samples for now$', 0));
  check(`${name} record`, await hasRecord(session, list));
  const version = await versionOf(session);
  check(`${name} engine version`, version === ENGINE, version);
  const isThere = await hasRecord(session, second, project);
  check(`${name} second project`, project !== null && isThere);
  check(`${name} apart`, !(await hasRecord(session, second)));
  const later = await addRecord(session);
  const isKept = later.list !== null && (await hasRecord(session, later.list));
  check(`${name} new record`, isKept, later.code);
  const read = await readKey(session);
  check(`${name} key`, read === '200', read);
  check(`${name} engine`, processesOf(`${engineFile} start `).length === 1);
  check(`${name} question`, !isAsking());
  // Its updater did its work, so nobody is sent to the download page.
  check(`${name} notice`, !started.shows('^A new version is ready$', 0));
  picture(name.replace(' ', '-'));
}

/** Every file is as in the allowed zip, and macOS takes it as ours. */
function isAsAllowed(name) {
  const fresh = join(wanted, `${PRODUCT}.app`);
  check(`${name} files`, works('diff', '-r', '--no-dereference', app, fresh));
  check(`${name} signature`, works('codesign', '--verify', '--deep', app));
  check(`${name} apple`, works('spctl', '--assess', '--type', 'execute', app));
  // With it, macOS runs a read-only copy, which can't be updated again.
  const marks = run('xattr', app).split('\n');
  check(`${name} mark`, !marks.includes('com.apple.quarantine'));
}

/** The menu offers it only after macOS has found it to be ours. */
const downloads = async (started) =>
  Boolean(await until(300, () => started.item(...UPDATE_ITEM) === 'plain'));

/** What the older app left, before the new one opens it for the first time. */
const kept = join(folder, 'kept');

/** "Later" changes nothing, and quitting installs without a word. */
async function byQuitting() {
  await installOld('old 1');
  await checkRule();
  const started = await Started.open();
  const entries = await fill(started);
  check('found 1', await downloads(started));
  check('found 2', versionNow() === older.version);
  const noted = readFileSync(join(support, 'updates'), 'utf8');
  check('found 3', noted === `${VERSION}\n`);
  check('later 1', await started.comesBack());
  picture('question');
  check('later 2', started.press('^Later$') && (await started.gone(QUESTION)));
  await sleep(3000);
  check('later 3', started.isRunning && versionNow() === older.version);
  await started.quit();
  const isNew = () => versionNow() === VERSION && !isInstalling();
  check('quit 1', Boolean(await until(300, isNew)));
  await sleep(3000);
  // Only "Restart Now" opens it again.
  check('quit 2', processesOf(program).length === 0);
  run('ditto', support, kept);
  isAsAllowed('quit');
  const updated = await Started.open();
  await hasAll(updated, 'after quitting', entries);
  await updated.quit();
  return entries;
}

/** Staying keeps everything open, and "Restart to Update" opens the new one. */
async function byRestarting(entries) {
  // Nobody goes back to the older app with what the new one has opened.
  rmSync(support, { recursive: true });
  run('ditto', kept, support);
  await installOld('old 2');
  const started = await Started.open();
  check('old 3', started.shows('^Nothing planned today', 30));
  const session = await started.lumen();
  check('old 4', started.shows(LUMEN, 30));
  check('found 4', await downloads(started));
  const answer = await longAnswer(session);
  check('stay 1', answer.passed, answer.code);
  check('stay 2', await started.comesBack());
  check('stay 3', started.press('^Restart Now$'));
  check('stay 4', started.shows('^Lumen is still working'));
  picture('stay');
  check('stay 5', started.press('^Go back$'));
  await sleep(5000);
  check('stay 6', started.isRunning && versionNow() === older.version);
  check('stay 7', Boolean(await sessionNow()));
  await answer.end();

  const since = Date.now();
  const seconds = () => (Date.now() - since) / 1000;
  check('restart 1', started.menu(...UPDATE_ITEM));
  const nobody = () => processesOf(engineFile).length === 0;
  check('restart 2', Boolean(await until(10, nobody)));
  const engine = seconds();
  const isGone = await until(20, () => !started.isRunning);
  // With five more seconds, the app had to end without its installer.
  const rest = seconds() - engine;
  const word = `${engine.toFixed(1)} and ${rest.toFixed(1)}`;
  check('restart 3', isGone && rest < 4.5, word);
  const pid = await until(300, () => processesOf(program)[0]?.pid);
  check('restart 4', Boolean(pid), `${seconds().toFixed(1)}`);
  if (!pid) throw new Error('The installer did not open the app');
  const updated = new Started(pid);
  await hasAll(updated, 'after restarting', entries);
  isAsAllowed('restart');
  await updated.quit();
}

async function main() {
  mkdirSync(shown, { recursive: true });
  const source = join(import.meta.dirname, 'hands.swift');
  run('swiftc', '-O', source, '-o', hands);
  if (!works(hands, 'trusted')) throw new Error('This Mac lets nobody press');
  for (const path of [app, support])
    if (existsSync(path)) throw new Error('The app was here before');
  if ((await describeFile(oldZip)).sha256 !== oldSum)
    throw new Error('The older app is another file');
  await fetchNew();
  newKeychain();
  await byRestarting(await byQuitting());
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
    const line = /update-check\.mjs:(\d+)/u.exec(error?.stack ?? '')?.[1];
    check('end', false, `after ${last}, line ${line ?? 'unknown'}`);
  }
);
for (const { pid } of processesOf(join(app, 'Contents')))
  works('kill', '-KILL', String(pid));
process.exit(failed ? 1 : 0);
