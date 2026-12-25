// Usage: takeover-check.mjs alone|stop|finish APP LUMEN_FOLDER NEW_FOLDER, on a
// hosted Mac only. Copies the data of a separate Lumen into the signed app, as
// a person does. Every entry is made up.
// "alone" does all of it on a Mac without Lumen: it makes the data, says "Not
// now", tries it with a full disk, ends the app during a copy, cancels one, ends
// the process that copies, ends the app twice before anybody has seen the copy,
// opens this app's own Lumen once and enters an AI key there, finishes a copy
// and goes back to Lumen. Last, a click in Lumen while both have data copies
// nothing. What an earlier check left goes aside.
// "stop" and "finish" follow a click in Lumen, which opens the app: one ends it
// during the copy, the other lets it finish. A copy that is over in a moment
// can't be stopped, so Lumen needs a file of a few gigabytes for "stop".
// The log is public: it gets the short name of each check, PASS or FAIL, and
// for some a number or a fixed word. NEW_FOLDER keeps nothing worth uploading.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statfsSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA_NAME, PRODUCT } from './app-info.mjs';
import { addRecord, answersFromIt, call, hasRecord } from './lumen-use.mjs';

// Only the two variables together stand for a hosted machine.
if (
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'darwin'
)
  throw new Error('This check fills the disk and the keychain: hosted Macs only');
const [part] = process.argv.slice(2);
const [app, old, folder] = process.argv.slice(3).map((path) => resolve(path));
if (!folder) throw new Error('A part, an app and two folders are needed');
const support = join(homedir(), 'Library/Application Support');
// The app looks nowhere else.
if (old !== join(support, 'Lumen')) throw new Error('Not the folder of Lumen');
process.umask(0o077);

const theirs = join(old, 'data');
const ours = join(support, DATA_NAME, 'Lumen');
const data = join(ours, 'data');
const later = join(support, DATA_NAME, 'lumen-later');
const handover = join(old, 'upgrade/handover');
const result = join(handover, 'result.json');
/** The folder of an older Nightly, which nobody may touch. */
const older = join(support, 'Tuturuuu Desktop Nightly');
const program = join(app, 'Contents/MacOS', PRODUCT);
const engineFile = join(app, 'Contents/Resources/lumen/lumen');
const hands = join(folder, 'hands');
const filler = join(folder, 'filler');
const note = join(ours, 'takeover.json');
const MINUTES = 25;
const LIMITS = { encoding: 'utf8', killSignal: 'SIGKILL', timeout: 90_000 };
const SAYS = {
  question: '^Copy your data from Lumen\\?$',
  plain: 'is not encrypted in Tuturuuu',
  copying: '^Copying your data from Lumen',
  full: '^There isn.t enough free space$',
  cancelled: '^You cancelled the copy$',
  failed: '^The copy didn.t work$',
  done: '^Your Lumen data is now in Tuturuuu$',
  hasOwn: '^Nothing was copied from Lumen$',
  lumen: '^(Explorer|Datasets|Open menu)$',
  removing: '^An AI key is still being removed$',
  left: '^Your data from the Lumen app isn.t here yet$',
};

/** What a command says stays out of the log, also when it fails. */
const run = (command, ...args) =>
  execFileSync(command, args, { ...LIMITS, stdio: 'pipe' });
const works = (command, ...args) =>
  spawnSync(command, args, { ...LIMITS, stdio: 'ignore' }).status === 0;

let failed = 0;
let last = 'the start';
/** The word is a number or a fixed code, never a path or an entry. */
function check(name, passed, word = '') {
  const more = /^[\w ,.-]{1,60}$/u.test(word) ? ` (${word})` : '';
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${more}`);
  last = name;
  if (!passed) failed += 1;
}

async function until(seconds, probe, pause = 200) {
  const end = Date.now() + seconds * 1000;
  do {
    const value = await probe();
    if (value) return value;
    await sleep(pause);
  } while (Date.now() < end);
  return null;
}

/** Processes by the start of their line: the program's path, then arguments. */
const processesOf = (start) =>
  run('/bin/ps', '-axww', '-o', 'pid=,args=')
    .split('\n')
    .map((line) => line.trim().match(/^(\d+) (.*)$/u))
    .filter((parts) => parts?.[2].startsWith(start))
    .map(([, pid]) => Number(pid));
/** The process of the app that copies. */
const copiers = () =>
  run('/bin/ps', '-axww', '-o', 'pid=,args=')
    .split('\n')
    .filter((line) => line.includes(app) && line.includes('NodeService'))
    .map((line) => Number.parseInt(line, 10));
/** The part of macOS that asks the person. Nobody answers here. */
const isAsking = () => works('pgrep', '-x', 'SecurityAgent');

/** One start of the app, without the variables of this test. */
class Started {
  constructor(pid) {
    this.pid = pid;
  }
  static async find(seconds) {
    const pid = await until(seconds, () => processesOf(program)[0]);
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
    return Started.find(15);
  }
  #use = (...args) => works(hands, String(this.pid), ...args);
  shows = (pattern, seconds = 15) =>
    this.#use('wait', String(seconds), pattern);
  press = (pattern) => this.#use('press', pattern);
  menu = (...names) => this.#use('menu', ...names);
  /** macOS checks the whole app before the question comes. */
  agrees = () => this.shows(SAYS.question, 60) && this.press('^Copy$');
  /** Ends the app at once, and waits for everything that belongs to it. */
  async kill() {
    process.kill(this.pid, 'SIGKILL');
    return Boolean(await until(15, () => processesOf(app).length === 0));
  }
  async quit() {
    process.kill(this.pid, 'SIGTERM');
    if (await until(20, () => processesOf(app).length === 0)) return;
    await this.kill();
    throw new Error('The app did not quit');
  }
}

const filesIn = (root) =>
  existsSync(root)
    ? readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .sort()
    : [];
/** Quick, because it runs while the app copies. */
const tracesOf = (root) =>
  JSON.stringify(
    readdirSync(root, { recursive: true })
      .sort()
      .map((name) => {
        const info = lstatSync(join(root, name), { bigint: true });
        return [name, info.mode, info.ino, info.size, info.mtimeNs].join();
      })
  );
function sumOf(path) {
  const hash = createHash('sha256');
  const piece = Buffer.allocUnsafe(1 << 20);
  const file = openSync(path, 'r');
  for (let n = readSync(file, piece); n > 0; n = readSync(file, piece))
    hash.update(piece.subarray(0, n));
  closeSync(file);
  return hash.digest('hex');
}

/** Looks at a copy, because a look can change a database. */
function read(database, work) {
  const place = join(folder, 'look');
  rmSync(place, { recursive: true, force: true });
  mkdirSync(place);
  for (const end of ['', '-wal'])
    if (existsSync(database + end))
      copyFileSync(database + end, join(place, `lumen.db${end}`));
  const db = new DatabaseSync(join(place, 'lumen.db'));
  try {
    return work(db);
  } finally {
    db.close();
  }
}
const partsOf = (root) =>
  filesIn(root)
    .map((path) => path.slice(root.length + 1))
    .filter((name) => /^(?:projects\/[0-9a-f-]{36}\/)?lumen\.db$/u.test(name));
/** What a person has made, in the first project and in all the others. */
const entriesOf = (root) =>
  JSON.stringify(
    partsOf(root).map((name) => [
      name,
      read(join(root, name), (db) =>
        [
          'SELECT id, collection_id, data, deleted FROM records ORDER BY id',
          'SELECT id, collection_id, hash FROM raw_inputs ORDER BY id',
          'SELECT id, question, answer FROM chat_turns ORDER BY id',
          'SELECT id, name FROM local_projects ORDER BY id',
        ].map((sql) => db.prepare(sql).all())
      ),
    ])
  );
const isPaused = (root) =>
  partsOf(root).every((name) =>
    read(join(root, name), (db) => {
      const key = "SELECT value FROM meta WHERE key = 'setting.mind.running'";
      return db.prepare(key).get()?.value === 'false';
    })
  );
/** Files of the person beside the databases, in every project. */
const FILES = /^(?:projects\/[0-9a-f-]{36}\/)?(?:raw|uploads)\//u;
const filesOf = (root) =>
  filesIn(root)
    .map((path) => path.slice(root.length + 1))
    .filter((name) => FILES.test(name))
    .map((name) => `${name} ${sumOf(join(root, name))}`)
    .join('\n');

const halves = () =>
  existsSync(ours)
    ? readdirSync(ours).filter((name) => name.startsWith('data.new-'))
    : [];
/** From here on Lumen is closed, and its files are being copied. */
const copies = (seconds = 150) => until(seconds, () => halves()[0], 20);

/** Ends the app while it copies. Lumen's data stays, and no half of it is used. */
async function stopHalfway(name, started) {
  check(`${name} 1`, Boolean(await copies()));
  const before = tracesOf(theirs);
  check(`${name} 2`, await started.kill());
  // Otherwise the copy was over already, and this shows nothing.
  check(`${name} 3`, !existsSync(join(data, 'copied.json')));
  check(`${name} 4`, tracesOf(theirs) === before);
}

/** The note comes first, and the copy gets its place after it. */
const isPlaced = () => {
  try {
    if (!existsSync(join(data, 'copied.json'))) return false;
    return JSON.parse(readFileSync(note, 'utf8')).state === 'placed';
  } catch {
    return false;
  }
};
/** Copies that nobody has seen open are kept. */
const setAside = () =>
  readdirSync(ours).filter((name) => name.startsWith('data.aside-')).length;
/**
 * Ends the app when the copy has its place and nobody has seen it, and opens it
 * again at once, while the engine may still be ending. It has to ask again.
 */
async function stopUnseen(name, started, isOpening, button) {
  const engine = `${engineFile} start --port `;
  const isThere = () => isPlaced() && (!isOpening || processesOf(engine)[0]);
  check(`${name} 1`, Boolean(await until(300, isThere, 5)));
  process.kill(started.pid, 'SIGKILL');
  // Otherwise it was open already, and this shows nothing.
  check(`${name} 2`, isPlaced());
  await until(15, () => !processesOf(program).includes(started.pid), 20);
  const kept = setAside();
  const next = await Started.open();
  check(`${name} 3`, next.shows(SAYS.question, 60));
  check(`${name} 6`, setAside() === kept + 1);
  check(`${name} 4`, !existsSync(join(data, 'lumen.db')) && !existsSync(note));
  check(`${name} 5`, next.press(button));
  return next;
}

/** Waits for the whole copy and compares it with Lumen's own data. */
async function finishes(name, started) {
  const isSaid = started.shows(SAYS.done, 300);
  check(`${name} 1`, isSaid);
  if (!isSaid) throw new Error('The copy did not finish');
  const before = tracesOf(theirs);
  check(`${name} 2`, entriesOf(data) === entriesOf(theirs));
  check(`${name} 3`, filesOf(data) === filesOf(theirs));
  check(`${name} 4`, isPaused(data));
  check(`${name} 5`, halves().length === 0);
  const names = ['secrets.json', 'key-slots.json', 'audit-signing.pem'];
  const isTheirs = (key) =>
    existsSync(join(data, key)) &&
    existsSync(join(theirs, key)) &&
    sumOf(join(data, key)) === sumOf(join(theirs, key));
  check(`${name} 6`, !names.some(isTheirs));
  check(`${name} 7`, !isAsking());
  check(`${name} 8`, started.press('^OK$'));
  check(`${name} 9`, tracesOf(theirs) === before);
}

/** What the running engine of a folder wrote there, once it answers. */
async function sessionIn(root) {
  try {
    const { port, open } = JSON.parse(
      readFileSync(join(root, 'lumen.pid'), 'utf8')
    );
    if (open !== false) return null;
    const secret = readFileSync(join(root, 'session-token'), 'utf8').trim();
    const session = { origin: `http://127.0.0.1:${port}`, secret };
    return (await call(session, 'GET', 'meta')).status === 200 ? session : null;
  } catch {
    return null;
  }
}

/** Choices on screen: the first of Lumen, the second of the empty one here. */
const CHOICES = [
  ['lumen.textSize', '110'],
  ['lumen.review', 'off'],
];
const choose = (session, [key, value]) =>
  call(session, 'PATCH', 'preferences', { [key]: value });
const choicesIn = async (session) =>
  (await call(session, 'GET', 'preferences')).value ?? {};
/** What the page of Lumen in the app keeps in the browser. */
const browser = join(support, DATA_NAME, 'Partitions/lumen/Local Storage');
const isInBrowser = ([key]) =>
  filesIn(browser).some((path) => readFileSync(path).includes(key));

/** An AI key for the first provider, as Lumen's page saves it. */
const enterKey = (session, label) =>
  call(session, 'POST', 'keys/openai/slots', {
    label,
    value: `made-up-${randomBytes(12).toString('hex')}`,
  });
const hasKey = async (session) => {
  const { value } = await call(session, 'GET', 'keys');
  const found = value?.providers?.find(({ name }) => name === 'openai');
  if (!found) throw new Error('Lumen does not say which keys it has');
  return found.slots.some(({ set }) => set);
};
/** Whether work in the background may use the key. Null: there is no choice. */
const inBackground = async (session) => {
  const { value } = await call(session, 'GET', 'keys');
  const found = value?.providers?.find(({ name }) => name === 'openai');
  return `${found?.background}`;
};
/** Lumen reads the key in use from the keychain, and sends it nowhere. */
const readsKey = async (session) =>
  (await call(session, 'POST', 'keys/openai/allow')).status < 300;

/** Runs Lumen on a folder, without its window and without a keychain. */
async function inLumen(work, root = theirs) {
  mkdirSync(root, { recursive: true });
  const engine = spawn(engineFile, ['start', '--port', '51234', '--no-open'], {
    detached: true,
    env: {
      HOME: folder,
      LUMEN_HOME: root,
      LUMEN_KEYCHAIN: 'off',
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      TMPDIR: folder,
    },
    stdio: 'ignore',
  });
  const gone = new Promise((done) => {
    engine.once('error', done);
    engine.once('exit', done);
  });
  try {
    const session = await until(120, () => sessionIn(root));
    if (!session) throw new Error('Lumen did not start');
    return await work(session);
  } finally {
    if (engine.pid && engine.exitCode === null) process.kill(engine.pid);
    await gone;
  }
}

/** Large enough that a copy of it can be stopped. */
function aLargeFile() {
  const piece = randomBytes(64 << 20);
  mkdirSync(join(theirs, 'uploads'), { recursive: true });
  const file = openSync(join(theirs, 'uploads/made-up.zip'), 'wx');
  for (let number = 0; number < 64; number += 1) {
    piece.writeUInt32LE(number);
    writeSync(file, piece);
  }
  closeSync(file);
}

/** Takes space without writing to it, down to what the app calls too little. */
const FILLER = `
import Foundation
let file = open(CommandLine.arguments[1], O_CREAT | O_EXCL | O_RDWR, 0o600)
var store = fstore_t(fst_flags: UInt32(F_ALLOCATEALL), fst_posmode: F_PEOFPOSMODE, fst_offset: 0, fst_length: off_t(CommandLine.arguments[2])!, fst_bytesalloc: 0)
exit(file >= 0 && fcntl(file, F_PREALLOCATE, &store) != -1 && ftruncate(file, store.fst_length) == 0 ? 0 : 1)
`;
const freeBytes = () => {
  const { bavail, bsize } = statfsSync(support);
  return bavail * bsize;
};
function fillDisk() {
  for (let piece = 1; piece < 20 && freeBytes() > 400_000_000; piece += 1) {
    const size = Math.floor((freeBytes() - 300_000_000) / (piece > 5 ? 2 : 1));
    works(filler, join(folder, `full-${piece}`), `${size}`);
  }
  return freeBytes() < 500_000_000;
}
const emptyDisk = () => {
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder))
    if (/^full-\d+$/u.test(name)) rmSync(join(folder, name));
};

/** A keychain for this run only, so that the engine's own keys have a place. */
const keychain = join(
  homedir(),
  'Library/Keychains/takeover-check.keychain-db'
);
const SERVICE = 'com.tutur3u.lumen';
/** The names of the AI keys in there. The keys themselves are never asked for. */
const keysThere = () =>
  run('security', 'dump-keychain', keychain)
    .split(/^keychain: /mu)
    .filter((entry) => entry.includes(`"svce"<blob>="${SERVICE}"`))
    .map((entry) => /"acct"<blob>="([^"\n]+)"/u.exec(entry)?.[1] ?? '')
    .filter((name) => name.includes(':openai'))
    .sort()
    .join('\n');
function newKeychain() {
  const path = keychain;
  run('security', 'create-keychain', '-p', 'made-up', path);
  run('security', 'unlock-keychain', '-p', 'made-up', path);
  run('security', 'set-keychain-settings', path);
  run('security', 'list-keychains', '-d', 'user', '-s', path);
  run('security', 'default-keychain', '-d', 'user', '-s', path);
}

/** The kinds of the fields, for a comparison with what Lumen writes and reads. */
function sayFields(name, path) {
  const fields = Object.entries(JSON.parse(readFileSync(path, 'utf8')));
  const kinds = fields.map(([field, value]) => {
    const known = /^[a-z]{1,12}$/u.test(field) ? field : 'other';
    return `${known}:${value === null ? 'null' : typeof value}`;
  });
  console.log(`FIELDS ${name} ${kinds.sort().join(' ')}`);
}

/** Opens the Lumen in the app, which nobody has used since `alone` began it. */
async function openHere(started) {
  check('both 1', started.menu('Go', 'Lumen'));
  check('both 2', started.shows(SAYS.left, 60));
  check('both 3', started.press('^Open Lumen here anyway$'));
  const session = await until(120, () => sessionIn(data));
  if (!session) throw new Error('The empty Lumen does not start');
  return session;
}

/** Both have data of their own, so a click in Lumen copies nothing. */
async function bothHaveData() {
  renameSync(data, join(folder, 'copied'));
  rmSync(note);
  let started = await Started.open();
  // Without any data here, the app asks first.
  const isAsked = started.shows(SAYS.question, 60);
  check('both 0', isAsked && started.press('^Not now$'));
  let session = await openHere(started);
  const key = await enterKey(session, 'Third');
  check('both 4', key.status < 300, `${key.status}`);
  // Lumen refuses this one, and notes that somebody wanted to change something.
  const values = { 'default.ask.model': 'made-up' };
  const model = await call(session, 'PUT', 'settings', { values });
  check('both 5', model.status !== 404, `${model.status}`);
  await started.quit();
  const chosen = tracesOf(data);
  started = await Started.open();
  check('both 6', started.menu('File', 'Copy data from Lumen…'));
  check('both 7', started.shows(SAYS.hasOwn, 60) && started.press('^OK$'));
  check('both 8', tracesOf(data) === chosen);

  check('both 9', started.menu('Go', 'Lumen'));
  session = await until(120, () => sessionIn(data));
  if (!session) throw new Error('Lumen does not open again');
  const { list, code } = await addRecord(session);
  check('both 10', list !== null, code);
  await started.quit();
  const [before, mine] = [tracesOf(theirs), entriesOf(data)];

  const id = randomUUID();
  mkdirSync(handover, { recursive: true });
  rmSync(result, { force: true });
  const asked = join(handover, 'from-lumen.json');
  const made = new Date().toISOString();
  const wish = { form: 1, id, lumen: '0.7.2', data: theirs, format: 23, made };
  writeFileSync(asked, JSON.stringify(wish), { mode: 0o600 });
  sayFields('from-lumen', asked);
  started = await Started.open();
  check('both 11', started.shows(SAYS.hasOwn, 60));
  check('both 12', started.press('^OK$'));
  check('both 13', Boolean(await until(10, () => existsSync(result))));
  sayFields('result', result);
  const answer = JSON.parse(readFileSync(result, 'utf8'));
  check('both 14', answer.id === id);
  check('both 15', answer.state === 'failed' && answer.records === 0);
  check('both 16', tracesOf(theirs) === before && halves().length === 0);
  session = await until(120, () => sessionIn(data));
  if (!session) throw new Error('Lumen does not open after the click');
  check('both 17', await hasRecord(session, list));
  await started.quit();
  check('both 18', entriesOf(data) === mine);
  check('both 19', tracesOf(theirs) === before);
}

/**
 * Lumen could not reach the keychain when a key was removed. The app says so
 * instead of copying, and the person ends that removal in its Lumen.
 */
async function removesLater(slot, keys) {
  const waiting = () => {
    const path = join(data, 'key-removals.json');
    return JSON.parse(readFileSync(path, 'utf8')).removals.length;
  };
  const first = await inLumen((session) => call(session, 'DELETE', slot), data);
  check('waits 1', waiting() === 1, `${first.status}`);
  check('waits 2', keysThere() !== keys);
  const started = await Started.open();
  check('waits 3', started.menu('File', 'Copy data from Lumen…'));
  check('waits 4', started.shows(SAYS.removing, 60) && started.press('^OK$'));
  check('waits 5', started.menu('Go', 'Lumen'));
  check('waits 6', started.shows(SAYS.left, 60));
  check('waits 7', started.press('^Open Lumen here anyway$'));
  const session = await until(120, () => sessionIn(data));
  if (!session) throw new Error('The Lumen with the removal does not open');
  const { status } = await call(session, 'DELETE', slot);
  check('waits 8', status < 300, `${status}`);
  check('waits 9', waiting() === 0 && keysThere() === keys);
  await started.quit();
}

async function alone() {
  if (existsSync(old)) throw new Error('There is a Lumen on this Mac');
  const own = join(support, DATA_NAME);
  if (processesOf(app).length > 0) throw new Error('The app is running');
  if (existsSync(own)) renameSync(own, join(folder, 'earlier'));
  newKeychain();
  // An entry as the separate Lumen would have it, under the same service.
  const account = '0123456789abcdef:openai:0123456789abcdef';
  const entry = ['-s', SERVICE, '-a', account, '-w', 'made-up'];
  run('security', 'add-generic-password', ...entry, keychain);
  const list = await inLumen(async (session) => {
    const made = await addRecord(session);
    check('data 1', made.list !== null, made.code);
    const answer = await answersFromIt(session);
    check('data 2', answer.passed, answer.code);
    const { value } = await call(session, 'POST', 'workspaces', {
      name: 'Nhà bếp',
      project: 'Bếp ăn',
    });
    check('data 3', Boolean(value?.id));
    // A list with a file in the second project too.
    const inSecond = (path, body) =>
      call(session, 'POST', path, body, 30_000, value?.id);
    const second = await inSecond('collections', {
      name: 'Việc cần làm',
      fields: [{ key: 'title', label: 'Title', type: 'text' }],
    });
    const kept = await inSecond('data/raw', {
      collectionId: second.value?.id,
      source: 'file',
      name: 'Ghi chú.txt',
      value: Buffer.from('Mua gạo').toString('base64'),
    });
    check('data 4', Boolean(value?.id && kept.value?.input), `${kept.status}`);
    const chosen = await choose(session, CHOICES[0]);
    check('data 6', chosen.status < 300, `${chosen.status}`);
    return made.list;
  });
  aLargeFile();
  check('data 5', /^projects\/[^\n]*\/raw\//mu.test(filesOf(theirs)));
  mkdirSync(join(older, 'Lumen/data'), { recursive: true });
  writeFileSync(join(older, 'Lumen/data/lumen.db'), 'of the older one');
  const [before, olderBefore] = [tracesOf(theirs), tracesOf(older)];

  // The first start offers it, and does nothing without a yes.
  let started = await Started.open();
  check('offer 1', started.shows(SAYS.question, 60));
  check('offer 2', started.shows(SAYS.plain));
  check('offer 3', !existsSync(ours));
  check('offer 4', started.press('^Not now$'));
  check('offer 5', Boolean(await until(5, () => existsSync(later))));
  check('offer 6', started.press('^Start on this Mac$'));
  await started.quit();
  started = await Started.open();
  check('offer 7', !started.shows(SAYS.question, 15));
  check('offer 8', !existsSync(data));

  // A full disk. The menu asks again.
  check('full 1', fillDisk());
  check('full 2', started.menu('File', 'Copy data from Lumen…'));
  check('full 3', started.agrees());
  check('full 4', started.shows(SAYS.full, 30));
  emptyDisk();
  check('full 5', !existsSync(data) && halves().length === 0);
  check('full 6', tracesOf(theirs) === before);

  // The app ends during the copy, as in a power cut.
  check('stop 0', started.press('^Try again$') && started.agrees());
  await stopHalfway('stop', started);

  // The next start clears the half away and asks again.
  started = await Started.open();
  check('again 1', started.shows(SAYS.question, 60));
  check('again 2', halves().length === 0 && !existsSync(data));
  check('again 3', started.press('^Copy$'));
  check('cancel 1', Boolean(await copies(30)));
  check('cancel 2', started.press('^Cancel$'));
  check('cancel 3', started.shows(SAYS.cancelled));
  check('cancel 4', halves().length === 0 && !existsSync(data));

  // The process that copies ends alone.
  check('apart 1', started.press('^Try again$') && started.agrees());
  check('apart 2', Boolean(await copies(30)));
  const [copier] = copiers();
  check('apart 3', Boolean(copier));
  if (copier) process.kill(copier, 'SIGKILL');
  check('apart 4', started.shows(SAYS.failed));
  check('apart 5', halves().length === 0 && !existsSync(data));
  check('apart 6', tracesOf(theirs) === before);

  check('again 4', started.press('^Try again$') && started.agrees());
  started = await stopUnseen('placed', started, false, '^Copy$');
  started = await stopUnseen('opening', started, true, '^Not now$');

  // After "Not now", Lumen's page says what an empty start means.
  check('left 1', started.menu('Go', 'Lumen'));
  check('left 2', started.shows(SAYS.left, 60));
  check('left 3', !existsSync(join(data, 'lumen.db')));

  // Lumen here was opened once, and nobody has put anything into it.
  check('unused 1', started.press('^Open Lumen here anyway$'));
  check('unused 2', Boolean(await until(120, () => sessionIn(data))));
  check('unused 3', started.shows(SAYS.lumen, 30));
  // Its page takes over what the engine keeps, and has it in the browser then.
  const empty = await until(30, () => sessionIn(data));
  if (!empty) throw new Error('The empty Lumen does not answer');
  const chosen = await choose(empty, CHOICES[1]);
  check('choice 1', chosen.status < 300, `${chosen.status}`);
  // A key that is gone again leaves nothing behind that stops the copy.
  const gone = await enterKey(empty, 'Gone');
  const slot = `keys/openai/slots/${gone.value?.id}`;
  check('gone 1', (await hasKey(empty)) && keysThere().includes('\n'));
  const taken = await call(empty, 'DELETE', slot);
  check('gone 2', taken.status < 300, `${taken.status}`);
  check('gone 3', !(await hasKey(empty)) && keysThere() === account);
  // Nobody has put data into it with a key either.
  const first = await enterKey(empty, 'First');
  check('key 1', first.status < 300, `${first.status}`);
  check('key 2', (await hasKey(empty)) && (await readsKey(empty)));
  const keys = keysThere();
  check('key 3', keys.split('\n').length === 2 && keys.includes(account));
  // Its page and its work in the background have time to do what they do.
  await sleep(60_000);
  await started.quit();
  started = await Started.open();
  check('choice 2', started.menu('Go', 'Lumen'));
  // Before anybody can choose a model there, which would end the way to copy.
  check('left 4', started.shows(SAYS.left, 60));
  check('left 5', started.press('^Open Lumen here anyway$'));
  check('choice 3', started.shows(SAYS.lumen, 60));
  await started.quit();
  check('choice 4', isInBrowser(CHOICES[1]));

  // The app ends when the copy has its place: the folder with the key is back.
  let mine = tracesOf(data);
  started = await Started.open();
  check('key 4', started.menu('File', 'Copy data from Lumen…'));
  check('key 5', started.agrees());
  check('key 6', Boolean(await until(300, isPlaced, 5)));
  process.kill(started.pid, 'SIGKILL');
  check('key 7', isPlaced());
  await until(15, () => processesOf(app).length === 0);
  const kept = setAside();
  started = await Started.open();
  check('key 8', started.shows(SAYS.question, 60));
  check('key 9', tracesOf(data) === mine && !existsSync(note));
  check('key 18', setAside() === kept + 1);
  check('key 10', started.press('^Not now$'));
  check('key 11', started.menu('Go', 'Lumen'));
  check('left 6', started.shows(SAYS.left, 60));
  check('left 7', started.press('^Open Lumen here anyway$'));
  const back = await until(120, () => sessionIn(data));
  if (!back) throw new Error('The Lumen with the key does not open');
  check('key 12', (await hasKey(back)) && (await readsKey(back)));
  const extra = await enterKey(back, 'Waiting');
  await started.quit();
  await removesLater(`keys/openai/slots/${extra.value?.id}`, keys);
  mine = tracesOf(data);
  started = await Started.open();
  check('unused 4', started.menu('File', 'Copy data from Lumen…'));
  check('unused 5', started.agrees());
  await finishes('copy', started);
  check('copy 10', tracesOf(theirs) === before);
  const earlier = readdirSync(ours).filter((n) => n.startsWith('data.before-'));
  check('copy 11', earlier.length === 1);
  check('key 13', tracesOf(join(ours, earlier[0] ?? '')) === mine);

  // Something new here stays here, and nobody asks again.
  const session = await until(30, () => sessionIn(data));
  if (!session) throw new Error('The engine does not answer');
  // The page sends what the copy lacks as soon as it opens.
  check('choice 5', started.shows(SAYS.lumen, 60));
  await sleep(5_000);
  const copied = await choicesIn(session);
  check('choice 6', copied[CHOICES[0][0]] === CHOICES[0][1]);
  check('choice 7', !(CHOICES[1][0] in copied));
  // The key from before is not used here, and only new ones are removed.
  check('key 14', !(await hasKey(session)) && keysThere() === keys);
  const second = await enterKey(session, 'Second');
  check('key 15', second.status < 300 && (await hasKey(session)));
  const isRead = await readsKey(session);
  let choice = await inBackground(session);
  check('allow 1', isRead && choice === 'allowed', choice);
  const ended = await call(session, 'DELETE', 'keys/openai/allow');
  choice = await inBackground(session);
  check('allow 2', ended.status < 300 && choice === 'withdrawn', choice);
  const path = `keys/openai/slots/${second.value?.id}`;
  const removed = await call(session, 'DELETE', path);
  check('key 16', removed.status < 300, `${removed.status}`);
  check('key 17', !(await hasKey(session)) && keysThere() === keys);
  check('here 1', await hasRecord(session, list));
  const added = await call(session, 'POST', `collections/${list}/records`, {
    data: { title: 'Only here' },
  });
  check('here 2', added.status < 300, `${added.status}`);
  await started.quit();
  started = await Started.open();
  check('here 3', !started.shows(SAYS.question, 5));
  await started.quit();

  // The way back.
  check('back 1', tracesOf(theirs) === before);
  check('back 2', await inLumen((there) => hasRecord(there, list)));
  check('older 1', tracesOf(older) === olderBefore);

  await bothHaveData();
  check('both 20', !isAsking());
}

async function afterClick() {
  const started = await Started.find(120);
  // The click alone copies nothing: this app says first what it will do.
  check('ask 1', started.shows(SAYS.question, 60));
  check('ask 2', started.shows(SAYS.plain));
  check('ask 3', halves().length === 0 && !existsSync(join(data, 'lumen.db')));
  check('ask 4', started.press('^Copy$'));
  if (part === 'stop') {
    await stopHalfway('stop', started);
    check('stop 5', !existsSync(join(data, 'lumen.db')));
    return;
  }
  await finishes('copy', started);
  const answer = await until(10, () => existsSync(result));
  const { state, records } = answer
    ? JSON.parse(readFileSync(result, 'utf8'))
    : {};
  check('answer 1', state === 'copied', `${state}`);
  const count = 'SELECT count(*) AS n FROM records WHERE deleted = 0';
  const first = read(join(theirs, 'lumen.db'), (db) => db.prepare(count).get());
  check('answer 2', records >= first.n && first.n > 0, `${records}`);
}

async function main() {
  mkdirSync(folder);
  const source = join(import.meta.dirname, 'hands.swift');
  run('swiftc', '-O', source, '-o', hands);
  writeFileSync(`${filler}.swift`, FILLER);
  run('swiftc', '-O', `${filler}.swift`, '-o', filler);
  if (!works(hands, 'trusted')) throw new Error('This Mac lets nobody press');
  if (part === 'alone') await alone();
  else if (part === 'stop' || part === 'finish') await afterClick();
  else throw new Error('Unknown part');
  check('app 1', works('codesign', '--verify', '--deep', '--strict', app));
}

// An error names commands, files and what they said. The log gets its line.
const stopped = new Promise((_, reject) => {
  process.on('uncaughtException', reject);
  setTimeout(reject, MINUTES * 60_000, new Error('This took too long'));
});
const begun = Date.now();
await Promise.race([main(), stopped])
  .then(
    () => check('end', true, `${Math.round((Date.now() - begun) / 1000)} s`),
    (error) => {
      const line = /takeover-check\.mjs:(\d+)/u.exec(error?.stack ?? '')?.[1];
      check('end', false, `after ${last}, line ${line ?? 'unknown'}`);
    }
  )
  .finally(emptyDisk);
process.exit(failed ? 1 : 0);
