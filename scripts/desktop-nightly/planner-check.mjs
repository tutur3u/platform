// Usage: planner-check.mjs first|second APP FOLDER, on a hosted Mac only.
// Uses the planner of the signed app as a person does. Every entry is made up.
// "first" fills FOLDER/moved with the planner and its keychain; "second" runs
// on another Mac and opens them there. The log is public: it gets the short
// name of each check and PASS or FAIL. FOLDER/locked holds the details, which
// only we can open.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA_NAME, IDENTIFIER, PRODUCT } from './app-info.mjs';
import { isForUpdates, strangers, websiteFiles } from './names.mjs';
import { FEED_URL } from './release-files.mjs';

// Only the two variables together stand for a hosted machine.
if (
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'darwin'
)
  throw new Error('This check changes the login keychain: hosted Macs only');
const [part] = process.argv.slice(2);
const [app, folder] = process.argv.slice(3).map((path) => resolve(path));
if (!folder) throw new Error('A part, an app and a folder are needed');
process.umask(0o077);

const support = join(homedir(), 'Library/Application Support', DATA_NAME);
const data = join(support, 'This Mac');
const keychains = join(homedir(), 'Library/Keychains');
const moved = join(folder, 'moved');
const pictures = join(folder, 'pictures');
const hands = join(folder, 'hands');
/** Of the made-up keychains. They hold nothing but this test's own key. */
const PASSWORD = 'made-up';
const SERVICE = `${DATA_NAME} Safe Storage`;
const { RUNNER_NAME } = process.env;
const TASK = 'Buy rice';
const NEW_TASK = 'Water the plants';
/** Whoever has the key to this can open the details. We throw it away. */
const READER =
  'age1pq18a42alg6p8dvjzslfq7r554gxtaxzvnyqhxysf9j49alldfj4gys29vjc28w83skjud7ky3caq927mgm9c6748rplgapxv67pgc3f9ap29afqz5awft79s7tcv42aq4v8q0j5k9vqzz3j3vzhg9rzgv5v7v4c0czgsvlp6aq5c5u8nhpfref5q2nqx8a2qv8krz95qktyk5w2uje6lpjfu49sd3jrkte5rdvwj8mgskjfxgtv74ufr6hf2nq0wd5xe4nrrq85m7r4symkaupvwjxppsrx74yan34v7c6rwc3vgs952tp82ah23uq82qtg4x7cw6cshzkt3m34zsqn8p5sw2p32wme8xrccadpny832cfpn47zvyx3yhq2txg79f3rhzggrpnvjl3yax95a68j2afc8nkkhlwfr5j42tl3wg3kacgj2qvgzufg05glrymxp5twrzva7lfdl3txw0agnqfzse0gdx27hcu4l25f0gf5w9zxetaagr4qpv8v5pncunm5y2cmryt33pn0vh5xk5qxd39gfzqedwd97kx6ug6vyy82f6x59jj44gn0qfkhfdf3hq5jznjawvnw5uaz4wxrfp4pc0yq7cr8zv79w488mutc4ttnkg3r3harjlxhwx90ajeezpc2yjps77hefn3c5yttqv9hzet4ajvz655pykc92vatx9vyj0c38qd4yvhs9je6urnhukpfefzpq4skrn303jeqx6sgmm43taktd3zca7evadf4kez6y53h5cqhngxgkcppzxnncs0x42fwl2nhmmtvt0qz5p65zakkmd346vskn5q3jvc64czpwrpla5eygh2kye3sdexfxpcp3nkav7qpju5p5ats26rxf4jh3st7048xz448m8cvve88246rd3qx2uxwqvrx4gp3gvyvygrwauual462lz2vk4zegs2534ux2vedg4vgv2hje755pkw5g6h27pf4czsp4teq34pkqad7u03ecpxv024z38xja22vnff5uylacg3mfpe8gvheur2ws22eww7k6t8at7qwvxx8x4hwsuxhqn7z7ml56tplpmsejvn4t4kmdtk0z3d8f6e64g83atxvzmvsvkhl2ff79zg8865d94k2z5qtqgnja9ngnfgalqct7cgwvxpjjku5cfr4x43n9yhdekfx66zxsufz25w58j3kac34t6g2k7nudw7y3w04a6spe0kdhyhcwh8dwhvj7yf9lsnt0cfrvjxdvgduztzjdt3g9amlxks5yude0umevdf7u4uz7f6s8dtjqxzymmqwqsd2dky3gz388y3gadpjh60zf4f7sun4kzn8r8cf9d6kl845zf4tqcf3pfjt9egnd900nf5kly6x5adq5frwzhetf0evkmh29jpuvvtydtuvcvu4qkzkwfkd2sqqdpkvfz2et2482u6q4qplvc87cptnnt60yzxgg8ejph73ypjt8y4e9trczaq3209xcy5vs8f83gecl3zkhxskk8g2frr3f6tekacq5z9mqzj3m4lnn3m6gvejyae3ngyr42z9f2wyyexj5equ5nk4s4pxa5rvym4z74vqeh8yvxrqy33lrvy4uc7qsp55xn7a5chdaye2tgqc2l5y6u9cs2tn6m3v23nupq65l4y83x4u3f4442rxdg69qcrtnxrxmtx82208g3jz0q8pqwjqv59jml33v7pnxfg2cpsau2rnm9gvg6yw6uptze7a2t5uwc8cque5lx3xcz0uznq42umhlsun6jxw262tgwcqnxvm4teng9te9qn25nstpmzdqmw08qu2fjvc92mercqce47crfgrqkn54f74u0h64vyexxlznpxj3nklyrrt0ucm4g6cdnp9evk2deu7jlx4h9kk4zjksg2u9ks8phl8tpaq8yx5xe97wfp0k4ly5d0zpfd';
const AGE =
  'https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-darwin-arm64.tar.gz';
const AGE_SHA256 =
  '4df1e454ac5385da12332df159e74c1c834cd59aac80dc084d0dcac3a9ce4876';
/** Everything that the details may hold, besides the notes. */
const PICTURES = [
  ...['welcome', 'fresh', 'task', 'date-1', 'date-2', 'refused', 'copy'],
  ...['export', 'early'],
  ...['move-2', 'move-5'],
  ...['fail-1', 'fail-2', 'fail-3'],
];
const RETURN = '36';
const ESCAPE = '53';

// The job stops after 30 minutes. This leaves time to lock the details before.
const MINUTES = 12;
const LIMITS = { encoding: 'utf8', killSignal: 'SIGKILL', timeout: 120_000 };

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
/** If it can't start, the next step fails, and the log gets no error. */
const begin = (command, args, options) =>
  spawn(command, args, options).on('error', ({ message }) =>
    note('start', message)
  );

let failed = 0;
let last = 'the start';
function check(name, passed) {
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);
  last = name;
  if (passed) return;
  failed += 1;
  picture(`fail-${failed}`);
}
/** Noted: look-ups, answers, a way back, a signal, an export and an error. */
const notes = [];
const note = (name, text) => notes.push(`${name}: ${text}`);
const picture = (name) =>
  works('screencapture', '-x', join(pictures, `${name}.png`));

async function until(seconds, probe) {
  const end = Date.now() + seconds * 1000;
  do {
    const value = await probe();
    if (value) return value;
    await sleep(200);
  } while (Date.now() < end);
  return null;
}

/** The app itself, not its helpers. macOS lists the path and the arguments. */
function processOf(bundle) {
  const path = join(bundle, 'Contents/MacOS', PRODUCT).normalize('NFC');
  // Without a language, ps writes "Ứ" as signs that no path has.
  const ps = ['LC_ALL=en_US.UTF-8', '/bin/ps', '-axww', '-o', 'pid=,args='];
  const line = run('env', ...ps)
    .normalize('NFC')
    .split('\n')
    .map((text) => text.trim())
    .find((text) => text.replace(/^\d+ /u, '').startsWith(path));
  return line ? Number.parseInt(line, 10) : null;
}

/** One start of the app, from the first window to the last. */
class Started {
  constructor(bundle, pid) {
    this.bundle = bundle;
    this.pid = pid;
  }
  static async find(bundle) {
    const pid = await until(10, () => processOf(bundle));
    if (!pid) throw new Error('The app did not start');
    return new Started(bundle, pid);
  }
  /** Without the variables of this test, as from the Finder. */
  static open(...args) {
    return Started.openAt(app, ...args);
  }
  static openAt(bundle, ...args) {
    const { HOME, PATH, TMPDIR, USER } = process.env;
    execFileSync('open', ['-a', bundle, ...args], {
      ...LIMITS,
      env: { HOME, PATH, TMPDIR, USER },
      stdio: 'pipe',
    });
    return Started.find(bundle);
  }
  /** Straight from its file, with a variable or a first word of its own. */
  static run(bundle, { args = [], argv0, env = {} } = {}) {
    const { HOME, PATH, TMPDIR, USER } = process.env;
    begin(join(bundle, 'Contents/MacOS', PRODUCT), args, {
      argv0,
      detached: true,
      env: { HOME, PATH, TMPDIR, USER, ...env },
      stdio: 'ignore',
    }).unref();
    return Started.find(bundle);
  }
  #use = (...args) => works(hands, String(this.pid), ...args);
  shows = (pattern, seconds = 10) =>
    this.#use('wait', String(seconds), pattern);
  press = (pattern) => this.#use('press', pattern);
  click = (pattern) => this.#use('click', pattern, 'left');
  menu = (...names) => this.#use('menu', ...names);
  /** The red button of the window, and whether macOS lets anybody press it. */
  close = () => said(hands, String(this.pid), 'close').trim();
  /** Whether the app holds the planner's database open. */
  get isOpen() {
    const files = said('lsof', '-a', '-p', String(this.pid), '-Fn');
    return /\/mac\.db$/mu.test(files);
  }
  /** Whether the app itself waits for connections. */
  get listens() {
    const own = ['-a', '-p', String(this.pid)];
    return /^n/mu.test(said('lsof', ...own, '-iTCP', '-sTCP:LISTEN', '-Fn'));
  }
  get isRunning() {
    return processOf(this.bundle) === this.pid;
  }
  async quit() {
    process.kill(this.pid, 'SIGTERM');
    if (await until(10, () => !this.isRunning)) return;
    process.kill(this.pid, 'SIGKILL');
    throw new Error('The app did not quit');
  }
}

/** Opens the app and looks for a task, then quits. */
async function has(task, ...args) {
  const started = await Started.open(...args);
  started.menu('Go', 'Tasks');
  const found = started.shows(`^${task}$`);
  await started.quit();
  return found;
}

/** Home has a field with the same name, so Tasks has to be there first. */
async function add(started, task) {
  started.menu('Go', 'Tasks');
  const isGone = () => !started.shows('^Nothing planned today', 0);
  check('tasks', started.shows('^New list$', 30) && (await until(10, isGone)));
  await sleep(500);
  started.click('^Add a task$');
  run(hands, 'type', task);
  check('typed', started.shows(`^${task}$`, 5));
  run(hands, 'key', RETURN);
  return (await until(8, () => started.isOpen)) && started.shows(`^${task}$`);
}

const pathsIn = (root) =>
  readdirSync(root, { recursive: true }).map((name) => join(root, name));
const filesIn = (root) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
/** The files below a folder that hold a text, in the ways apps store text. */
const filesWith = (text, root) =>
  filesIn(root).filter((path) => {
    const bytes = readFileSync(path);
    return bytes.includes(text) || bytes.includes(Buffer.from(text, 'utf16le'));
  });
/** One checksum over the names, rights and bytes of the whole planner. */
function checksum() {
  const hash = createHash('sha256');
  for (const path of [data, ...pathsIn(data)].sort())
    hash.update(`${path}\0${statSync(path).mode}\0`);
  for (const file of filesIn(data).sort())
    hash.update(`${file}\0`).update(readFileSync(file));
  return hash.digest('hex');
}

/** The first of these is the login keychain, where the app looks first. */
function useKeychains(...names) {
  const paths = names.map((name) => join(keychains, `${name}.keychain-db`));
  for (const path of paths) {
    run('security', 'unlock-keychain', '-p', PASSWORD, path);
    run('security', 'set-keychain-settings', path);
  }
  run('security', 'list-keychains', '-d', 'user', '-s', ...paths);
  run('security', 'default-keychain', '-d', 'user', '-s', paths[0]);
}
function newKeychain(name) {
  const path = join(keychains, `${name}.keychain-db`);
  run('security', 'create-keychain', '-p', PASSWORD, path);
  useKeychains(name);
  return path;
}

/**
 * The names that macOS looked up for the app meanwhile. A look-up inside an
 * encrypted connection would not be seen, so the look for an update has to be.
 * A name shows no address: a second request to the same name is not noticed.
 */
async function lookups(work) {
  // A name that is still remembered would not be looked up again.
  run('sudo', 'dscacheutil', '-flushcache');
  run('sudo', 'killall', '-HUP', 'mDNSResponder');
  const capture = begin(
    'sudo',
    ['tcpdump', '-i', 'pktap,all', '-k', 'NP', '-n', '-l', 'udp port 53'],
    { stdio: ['ignore', 'pipe', 'ignore'] }
  );
  const closed = new Promise((resolve) => {
    capture.on('close', resolve);
  });
  let text = '';
  capture.stdout.on('data', (chunk) => {
    text += chunk;
  });
  await sleep(1500);
  await work();
  works('sudo', 'pkill', '-x', 'tcpdump');
  await closed;
  const names = text
    .split('\n')
    .filter((line) => line.includes(PRODUCT.slice(0, 8)))
    .flatMap((line) => line.match(/(?<=\b(?:A|AAAA|HTTPS)\? )\S+/gu) ?? []);
  return [...new Set(names)];
}

async function first() {
  const keychain = newKeychain('old');

  const isListThere = (await fetch(FEED_URL)).ok;
  const names = await lookups(async () => {
    const started = await Started.open();
    // On a new Mac the app asks first how to start.
    check('start 1', started.shows('^Use without an account$'));
    picture('welcome');
    started.press('^Start on this Mac$');
    check('start 2', started.shows('^Nothing planned today'));
    picture('fresh');
    check('start 3', !existsSync(join(data, 'places')));
    await sleep(8000);
    await started.quit();
  });
  note('network', names.join(' '));
  note('list', isListThere);
  // The look for an update; without it, this shows nothing about the others.
  check('network 1', names.some(isForUpdates));
  check('network 2', strangers(names, isListThere).length === 0);
  check('website 1', websiteFiles(support) === 0);
  const signingIn = await Started.open();
  check('network 3', signingIn.press('^Sign in$'));
  await sleep(10_000);
  await signingIn.quit();
  check('website 2', websiteFiles(support) > 0);

  let started = await Started.open();
  check('task 1', await add(started, TASK));
  picture('task');
  check(
    'files 1',
    works('security', 'find-generic-password', '-s', SERVICE, keychain)
  );
  check(
    'files 2',
    [data, ...pathsIn(data)].every((path) => !(statSync(path).mode & 0o077))
  );
  check('files 3', filesWith(TASK, data).length === 0);
  check('keychain 1', isRefused());

  await started.quit();
  check('files 4', filesWith(TASK, support).length === 0);
  // Everything asks for the planner at once while macOS checks the signature.
  for (const start of [2, 3]) check(`task ${start}`, await has(TASK));

  // The order of day and month follows the language of the Mac.
  started = await Started.open();
  started.menu('Go', 'Tasks');
  started.press(`^${TASK}$`);
  started.click('^Due: date$');
  run(hands, 'type', '12282026');
  picture('date-1');
  // In a small window the open task covers the list, which shows the date.
  started.press('^Close$');
  check('date 1', started.shows('^Mon 28 Dec$'));
  await started.quit();
  const defaults = (...args) => run('defaults', ...args);
  defaults('write', IDENTIFIER, 'AppleLanguages', '-array', 'vi-VN');
  defaults('write', IDENTIFIER, 'AppleLocale', 'vi_VN');
  started = await Started.open(`${IDENTIFIER}://start`);
  started.menu('Đi tới', 'Công việc');
  check('link 1', started.press(`^${TASK}$`));
  started.click('^Hạn: ngày$');
  run(hands, 'type', '29122026');
  picture('date-2');
  started.press('^Đóng$');
  check('date 2', started.shows('^T3 29/12$'));
  await started.quit();
  defaults('delete', IDENTIFIER, 'AppleLanguages');
  defaults('delete', IDENTIFIER, 'AppleLocale');

  started = await Started.open();
  check('export 0', started.shows(`^${TASK}$`));
  started.menu('File', 'Export a copy…');
  // The words in the window that asks where to save.
  started.shows('Anyone who opens this file can read it', 6);
  await sleep(1000);
  picture('export');
  run(hands, 'key', RETURN);
  const allExported = () =>
    ['', 'Desktop', 'Documents', 'Downloads']
      .map((name) => join(homedir(), name))
      .filter(existsSync)
      .flatMap((path) => readdirSync(path).map((name) => join(path, name)))
      .filter((path) => /\/Tuturuuu [^/]+\.jsonl$/u.test(path));
  const file = await until(8, () => allExported()[0]);
  check('export 1', Boolean(file) && readFileSync(file, 'utf8').includes(TASK));
  started.press('^OK$');
  await started.quit();

  // Right after the start, while the planner may still be opening.
  started = await Started.open();
  started.menu('File', 'Export a copy…');
  check('export 2', started.shows('Anyone who opens this file can read it'));
  picture('early');
  run(hands, 'key', ESCAPE);
  await started.quit();

  // A file is written only after "Save", also with an older one in its place.
  if (file) writeFileSync(file, 'older');
  started = await Started.open();
  check('export 3', started.shows(`^${TASK}$`));
  started.menu('File', 'Export a copy…');
  check('export 4', started.shows('Anyone who opens this file can read it'));
  await sleep(1000);
  await started.quit();
  check('export 5', allExported().join() === file);
  check('export 6', Boolean(file) && readFileSync(file, 'utf8') === 'older');
  started = await Started.open();
  check('export 7', started.shows(`^${TASK}$`));
  started.menu('File', 'Export a copy…');
  check('export 8', started.shows('Anyone who opens this file can read it'));
  const answer = started.close();
  await sleep(2000);
  // If macOS doesn't let anybody close it now, that's no PASS, only a note.
  const isOpen = started.shows(`^${TASK}$`, 1);
  note(
    'export, the red button',
    `${answer}, ${isOpen ? 'NOT TRIED' : 'closed'}`
  );
  const isSame =
    allExported().join() === file && readFileSync(file, 'utf8') === 'older';
  if (!isOpen || !isSame) check('export 9', isSame);
  await started.quit();

  await withArgument();

  const before = checksum();
  cpSync(keychain, join(folder, 'good'));
  await refuse(keychain);
  check('keychain 3', checksum() === before);
  cpSync(join(folder, 'good'), join(keychains, 'again.keychain-db'));
  rmSync(join(folder, 'good'));
  useKeychains('again');
  check('keychain 4', await has(TASK));

  await orders();
  await changedCopy();

  mkdirSync(moved);
  run('ditto', '-c', '-k', '--keepParent', data, join(moved, 'planner.zip'));
  cpSync(join(keychains, 'again.keychain-db'), join(moved, 'keychain'));
  writeFileSync(join(moved, 'mac'), RUNNER_NAME);
  chmodSync(join(moved, 'keychain'), 0o600);
}

/** Another program asks for the key. */
function isRefused() {
  const other = join(folder, 'other');
  cpSync(hands, other);
  run('codesign', '--force', '--sign', '-', '--identifier', IDENTIFIER, other);
  const answer = run(other, 'asks', SERVICE).trim();
  note('keychain 1', answer);
  // The two numbers for "it is there, and not for you".
  return ['-25308', '-25293'].includes(answer);
}

/** Started by a command with an argument, the planner stays closed. */
async function withArgument() {
  const started = await Started.open('--args', '--lang=en');
  check('argument 1', started.shows('started in an unusual way'));
  check('argument 2', !started.isOpen);
  started.press('^Restart Tuturuuu$');
  await until(10, () => !started.isRunning);
  const again = await Started.find(app);
  again.menu('Go', 'Tasks');
  check('argument 3', again.shows(`^${TASK}$`));
  await again.quit();
}

const copyOf = (...names) => {
  const copy = join(folder, ...names, basename(app));
  run('ditto', app, copy);
  return copy;
};
const answers = (port) =>
  until(5, () =>
    fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: AbortSignal.timeout(2000),
    }).then(
      ({ ok }) => ok,
      () => false
    )
  );
const isClosed = (started) =>
  started.shows('started in an unusual way') && !started.isOpen;

/** The cases of gate.ts and compiled-code.mjs, with the real app. */
async function orders() {
  const debug = '--remote-debugging-port=9222';
  let started = await Started.open('--args', debug);
  check('order 1', isClosed(started));
  // This also shows that `listens` sees a debugger, for the checks after it.
  check('order 2', Boolean(await answers(9222)) && started.listens);
  await started.quit();

  const switched = copyOf('x --remote-debugging-port=9223 ');
  const file = join(switched, 'Contents/MacOS', PRODUCT);
  const [argv0, ...args] = file.split(/ (?=--|\/)/u);
  started = await Started.run(switched, { argv0, args });
  const line = run('/bin/ps', '-ww', '-o', 'args=', '-p', String(started.pid));
  check('order 3', line === `${file}\n`);
  check('order 4', isClosed(started));
  check('order 5', Boolean(await answers(9223)));
  await started.quit();

  started = await Started.open();
  started.menu('Go', 'Tasks');
  check('order 6', Boolean(await until(8, () => started.isOpen)));
  check('order 7', !started.listens);
  process.kill(started.pid, 'SIGUSR1');
  await sleep(2000);
  check('order 8', !started.listens);
  note('signal', started.isRunning ? 'still runs' : 'ended');
  if (started.isRunning) await started.quit();

  const cache = join(folder, 'cache');
  started = await Started.run(app, { env: { NODE_COMPILE_CACHE: cache } });
  check('order 9', isClosed(started) && !existsSync(cache));
  await started.quit();
  const before = withOldName(copyOf('before'));
  started = await Started.run(before, { env: { NODE_COMPILE_CACHE: cache } });
  check('order 10', Boolean(await until(10, () => existsSync(cache))));
  // Signed anew, so macOS may ask about its key. Nobody answers here.
  process.kill(started.pid, 'SIGKILL');
  await until(5, () => !started.isRunning);

  started = await Started.openAt(copyOf('Ứng dụng của tôi'));
  started.menu('Go', 'Tasks');
  check('order 11', started.shows(`^${TASK}$`));
  await started.quit();

  // An ordinary start, from a folder that gate.ts does not take.
  started = await Started.openAt(copyOf('Apps ^ old'));
  check('order 12', isClosed(started));
  await started.quit();
}

/** Puts back what compiled-code.mjs changed in Electron. */
function withOldName(copy) {
  const program = join(
    copy,
    'Contents/Frameworks/Electron Framework.framework/Versions/A',
    'Electron Framework'
  );
  const bytes = readFileSync(program);
  const name = `\0${'NODE_COMPILE_CACHE'.padEnd(27, '\0')}`;
  const at = bytes.indexOf(name);
  if (at < 0) throw new Error('The name is not there');
  bytes.write('\0NODE_DISABLE_COMPILE_CACHE\0', at, 'latin1');
  writeFileSync(program, bytes);
  run('codesign', '--force', '--deep', '--sign', '-', copy);
  return copy;
}

/** The part of macOS that asks the person, or nothing. */
const asking = () => said('pgrep', '-x', 'SecurityAgent').split('\n')[0];

/** Answers macOS with "Deny" for 15 seconds, or until the app goes on. */
const deny = (goesOn) =>
  until(15, () => {
    if (goesOn()) return true;
    const agent = asking();
    if (agent && !works(hands, agent, 'press', '^Deny$'))
      run(hands, 'key', ESCAPE);
    return false;
  });

/** Takes the app off the keychain entry, then refuses it the key. */
async function refuse(keychain) {
  const list = ['set-generic-password-partition-list', '-S', 'apple:'];
  run('security', ...list, '-s', SERVICE, '-k', PASSWORD, keychain);
  const started = await Started.open();
  const isLocked = (seconds) =>
    started.shows('^Your data on this Mac is locked$', seconds);
  await deny(() => isLocked(1));
  check('keychain 2', isLocked(8));
  picture('refused');
  await started.quit();
}

/** The same app with one more file, signed by nobody. */
async function changedCopy() {
  const copy = copyOf('copy');
  writeFileSync(join(copy, 'Contents/Resources/more.txt'), 'more');
  run('codesign', '--force', '--deep', '--sign', '-', copy);

  // It may still be there from an earlier question.
  works('sudo', 'killall', 'SecurityAgent');
  const isQuiet = await until(5, () => !asking());
  check('copy 1', isQuiet && (await has(TASK)) && !asking());
  // An app that was killed leaves two files of the database behind. The proper
  // start above has put them away; a proper start alone changes nothing.
  const before = checksum();

  const started = await Started.openAt(copy);
  const isAsked = Boolean(await until(15, asking));
  check('copy 2', isAsked && started.isRunning);
  check('copy 3', !started.isOpen);
  picture('copy');
  const isForeign = (seconds) =>
    started.shows('could not confirm that this app is genuine', seconds);
  await deny(() => isForeign(1));
  check('copy 4', isForeign(8) && !started.isOpen);
  await started.quit();
  check('copy 5', checksum() === before);
  check('copy 6', await has(TASK));
}

async function second() {
  const isOther = readFileSync(join(moved, 'mac'), 'utf8') !== RUNNER_NAME;
  const hasKey = works('security', 'find-generic-password', '-s', SERVICE);
  check('move 1', RUNNER_NAME && isOther && !hasKey && !existsSync(support));
  const restore = () => {
    rmSync(data, { recursive: true, force: true });
    run('ditto', '-x', '-k', join(moved, 'planner.zip'), support);
  };

  const doesNotOpen = async (number) => {
    restore();
    const before = checksum();
    const started = await Started.open();
    const isSaid = started.shows('^The key on this Mac does not fit$');
    check(`move ${number}`, isSaid);
    picture(`move-${number}`);
    await started.quit();
    check(`move ${number + 1}`, checksum() === before);
  };

  newKeychain('empty');
  await doesNotOpen(2);
  rmSync(data, { recursive: true });

  // A planner is in use here already when the old one comes back.
  newKeychain('new');
  const started = await Started.open();
  // Nothing is here, so somebody has to choose how to start.
  check('choice 1', started.press('^Start on this Mac$'));
  check('move 4', await add(started, NEW_TASK));
  await started.quit();
  const own = join(folder, 'own');
  cpSync(data, own, { recursive: true });

  await doesNotOpen(5);

  cpSync(join(moved, 'keychain'), join(keychains, 'old.keychain-db'));
  // Only to know: help pages describe one of these two ways.
  useKeychains('new', 'old');
  note('move 7, the other way round', await has(TASK));
  useKeychains('old', 'new');
  check('move 7', await has(TASK));
  restore();
  useKeychains('old');
  check('move 8', await has(TASK));

  rmSync(data, { recursive: true });
  cpSync(own, data, { recursive: true });
  useKeychains('new');
  check('move 9', await has(NEW_TASK));
}

async function main() {
  mkdirSync(pictures, { recursive: true });
  const source = join(import.meta.dirname, 'hands.swift');
  if (!existsSync(hands)) run('swiftc', '-O', source, '-o', hands);
  if (!works(hands, 'trusted')) throw new Error('This Mac lets nobody press');
  if (existsSync(data)) throw new Error('There is a planner on this Mac');
  // Hosted Macs can share their number, so it is only noted, with the start.
  const facts = said('ioreg', '-rd1', '-c', 'IOPlatformExpertDevice');
  const number = facts.match(/"IOPlatformUUID" = .+/u)?.[0];
  note('Mac', `${number} ${said('sysctl', '-n', 'kern.bootsessionuuid')}`);
  await { first, second }[part]();
}
/** The notes and the pictures of the list, locked. Nothing else leaves. */
function lock() {
  const details = join(folder, 'details');
  const locked = join(folder, 'locked');
  const archive = join(folder, 'age.tar.gz');
  const https = ['--proto', '=https', '--proto-redir', '=https'];
  run('curl', '-qfsSL', ...https, '--max-time', '60', '-o', archive, AGE);
  const sum = createHash('sha256').update(readFileSync(archive)).digest('hex');
  if (sum !== AGE_SHA256) throw new Error('This is not the tool we know');
  run('tar', '-xzf', archive, '-C', folder, 'age/age');
  mkdirSync(details);
  writeFileSync(join(details, 'notes.txt'), `${notes.join('\n')}\n`);
  for (const name of PICTURES.map((picture) => `${picture}.png`))
    if (existsSync(join(pictures, name)))
      cpSync(join(pictures, name), join(details, name));
  const plain = join(folder, 'details.tar');
  run('tar', '-cf', plain, '-C', folder, 'details');
  run(join(folder, 'age/age'), '-r', READER, '-o', `${plain}.age`, plain);
  // Only a finished file gets the place from which it is uploaded.
  mkdirSync(locked);
  renameSync(`${plain}.age`, join(locked, 'details.tar.age'));
}
// An error names commands, files and what they said, so the log gets none of it.
const stopped = new Promise((_, reject) => {
  process.on('uncaughtException', reject);
  setTimeout(reject, MINUTES * 60_000, new Error('This took too long'));
});
await Promise.race([main(), stopped]).then(
  () => check('end', true),
  (error) => {
    note('error', `after ${last}: ${error?.message}`.slice(0, 4000));
    check('end', false);
  }
);
try {
  lock();
  console.log('There is a file with details');
} catch {
  console.log('There is no file with details');
}
process.exit(failed ? 1 : 0);
