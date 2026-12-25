// What takeover-check.mjs works with: the signed app and what it shows, the
// folders of both apps, an engine without a window, a disk and a keychain.
// Loading this already ends the check on any Mac that is not a hosted one.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statfsSync,
  statSync,
  writeSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA_NAME, PRODUCT } from './app-info.mjs';
import { call } from './lumen-use.mjs';
import { ANSWERS, lineOf, pressUntilAnswered } from './press-again.mjs';
import { diskLine, spaceFor, watchCopy } from './watch-copy.mjs';

// Only the two variables together stand for a hosted machine.
if (
  process.env.GITHUB_ACTIONS !== 'true' ||
  process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'darwin'
)
  throw new Error(
    'This check fills the disk and the keychain: hosted Macs only'
  );
export const [part] = process.argv.slice(2);
export const [app, old, folder] = process.argv
  .slice(3)
  .map((path) => resolve(path));
if (!folder) throw new Error('A part, an app and two folders are needed');
export const support = join(homedir(), 'Library/Application Support');
// The app looks nowhere else.
if (old !== join(support, 'Lumen')) throw new Error('Not the folder of Lumen');
process.umask(0o077);

export const theirs = join(old, 'data');
export const ours = join(support, DATA_NAME, 'Lumen');
export const data = join(ours, 'data');
export const later = join(support, DATA_NAME, 'lumen-later');
export const handover = join(old, 'upgrade/handover');
export const result = join(handover, 'result.json');
/** The folder of an older Nightly, which nobody may touch. */
export const older = join(support, 'Tuturuuu Desktop Nightly');
const program = join(app, 'Contents/MacOS', PRODUCT);
const engineFile = join(app, 'Contents/Resources/lumen/lumen');
export const hands = join(folder, 'hands');
export const note = join(ours, 'takeover.json');
export const MINUTES = 35;
const COPY_ENTRY = 'Copy data from Lumen…';
const LIMITS = { encoding: 'utf8', killSignal: 'SIGKILL', timeout: 90_000 };
export const SAYS = {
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
export const run = (command, ...args) =>
  execFileSync(command, args, { ...LIMITS, stdio: 'pipe' });
export const works = (command, ...args) =>
  spawnSync(command, args, { ...LIMITS, stdio: 'ignore' }).status === 0;

/** with-limits.mjs reads this line and ends a part that takes longer. */
export const begins = (name, seconds) => console.log(`PART ${name} ${seconds}`);

export let failed = 0;
export let last = 'the start';
/** The word is a number or a fixed code, never a path or an entry. */
export function check(name, passed, word = '') {
  const more = /^[\w ,.-]{1,60}$/u.test(word) ? ` (${word})` : '';
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${more}`);
  last = name;
  if (!passed) failed += 1;
}

/** A line of fixed words and numbers, made in watch-copy.mjs. */
function say(line) {
  console.log(line);
}

export async function until(seconds, probe, pause = 200) {
  const end = Date.now() + seconds * 1000;
  do {
    const value = await probe();
    if (value) return value;
    await sleep(pause);
  } while (Date.now() < end);
  return null;
}

/** Processes by the start of their line: the program's path, then arguments. */
export const processesOf = (start) =>
  run('/bin/ps', '-axww', '-o', 'pid=,args=')
    .split('\n')
    .map((line) => line.trim().match(/^(\d+) (.*)$/u))
    .filter((parts) => parts?.[2].startsWith(start))
    .map(([, pid]) => Number(pid));
/** The process of the app that copies. */
export const copiers = () =>
  run('/bin/ps', '-axww', '-o', 'pid=,args=')
    .split('\n')
    .filter((line) => line.includes(app) && line.includes('NodeService'))
    .map((line) => Number.parseInt(line, 10));
/** The part of macOS that asks the person. Nobody answers here. */
export const isAsking = () => works('pgrep', '-x', 'SecurityAgent');

/** One start of the app, without the variables of this test. */
export class Started {
  constructor(pid) {
    this.pid = pid;
    this.since = Date.now();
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
  /** The helper looks for so long, and gets a little more to end. */
  shows = (pattern, seconds = 15) =>
    spawnSync(hands, [`${this.pid}`, 'wait', `${seconds}`, pattern], {
      ...LIMITS,
      stdio: 'ignore',
      timeout: (seconds + 30) * 1000,
    }).status === 0;
  /** The same look as `shows`, but beside others: text, "" for none, or null. */
  #looks = (pattern, seconds) =>
    new Promise((resolve) => {
      const words = [`${this.pid}`, 'wait', `${seconds}`, pattern];
      const look = spawn(hands, words, {
        killSignal: 'SIGKILL',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: (seconds + 30) * 1000,
      });
      let text = '';
      look.stdout.setEncoding('utf8').on('data', (more) => {
        text += more;
      });
      look.once('error', () => resolve(null));
      look.once('close', (code) =>
        resolve(code === 0 ? text.trim() : code === 1 ? '' : null)
      );
    });
  /** Waits as `shows(SAYS.done, 300)` does, and says what is there meanwhile. */
  copyEnds(earlier) {
    const { question } = SAYS;
    const known = ANSWERS.map((one) => new RegExp(one, 'u'));
    const isQuestion = (one) => one.test('Copy your data from Lumen?');
    const others = ANSWERS.filter((_, n) => !isQuestion(known[n])).join('|');
    const numberOf = (text) => known.findIndex((one) => one.test(text)) + 1;
    return watchCopy({
      isDone: async () => Boolean(await this.#looks(SAYS.done, 300)),
      windows: async () => {
        const looks = [this.#looks(question, 1), this.#looks(others, 1)];
        const [asked, other] = await Promise.all(looks);
        return [asked && true, other && numberOf(other)];
      },
      hasHalf: () => halves().length > 0,
      hasPlace: () => existsSync(join(data, 'copied.json')),
      state: () =>
        existsSync(note)
          ? JSON.parse(readFileSync(note, 'utf8')).state
          : 'none',
      isCopying: () => copiers().length > 0,
      isEngine: () => processesOf(`${engineFile} start --port `).length > 0,
      isAsking,
      freeBytes,
      isUnchanged: () => tracesOf(theirs) === earlier,
      say,
      sleep,
    });
  }
  press = (pattern) => this.#use('press', pattern);
  menu = (...names) => this.#use('menu', ...names);
  /** Chooses "Copy data from Lumen…" until the app answers with `pattern`. */
  asksToCopy(name, pattern) {
    const noted = () => (existsSync(note) ? readFileSync(note, 'utf8') : null);
    const before = noted();
    const says = (seconds, ...words) =>
      spawnSync(hands, [`${this.pid}`, ...words], {
        ...LIMITS,
        timeout: (seconds + 30) * 1000,
      });
    const answer = pressUntilAnswered({
      since: this.since,
      wanted: new RegExp(pattern, 'u'),
      press() {
        const { status, stdout } = says(60, 'menu', 'File', COPY_ENTRY);
        if (status === 0) return 'pressed';
        return stdout?.trim() === 'cannot be chosen' ? 'refused' : 'missing';
      },
      look(seconds) {
        const all = ANSWERS.join('|');
        const { status, stdout } = says(seconds, 'wait', `${seconds}`, all);
        return status === 0 ? stdout.trim() : null;
      },
      state: () => {
        const isSame = processesOf(program).join() === `${this.pid}`;
        if (!isSame || noted() !== before) return 'changed';
        return halves().length > 0 ? 'begun' : 'free';
      },
    });
    console.log(lineOf(name, answer));
    return answer.isShown;
  }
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
export const tracesOf = (root) =>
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
export function read(database, work) {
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
export const entriesOf = (root) =>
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
export const filesOf = (root) =>
  filesIn(root)
    .map((path) => path.slice(root.length + 1))
    .filter((name) => FILES.test(name))
    .map((name) => `${name} ${sumOf(join(root, name))}`)
    .join('\n');

export const halves = () =>
  existsSync(ours)
    ? readdirSync(ours).filter((name) => name.startsWith('data.new-'))
    : [];
/** From here on Lumen is closed, and its files are being copied. */
export const copies = (seconds = 150) => until(seconds, () => halves()[0], 20);

/** Ends the app while it copies. Lumen's data stays, and no half of it is used. */
export async function stopHalfway(name, started) {
  check(`${name} 1`, Boolean(await copies()));
  const before = tracesOf(theirs);
  check(`${name} 2`, await started.kill());
  // Otherwise the copy was over already, and this shows nothing.
  check(`${name} 3`, !existsSync(join(data, 'copied.json')));
  check(`${name} 4`, tracesOf(theirs) === before);
}

/** The note comes first, and the copy gets its place after it. */
export const isPlaced = () => {
  try {
    if (!existsSync(join(data, 'copied.json'))) return false;
    return JSON.parse(readFileSync(note, 'utf8')).state === 'placed';
  } catch {
    return false;
  }
};
/** Copies that nobody has seen open are kept. */
export const setAside = () =>
  readdirSync(ours).filter((name) => name.startsWith('data.aside-')).length;
/**
 * Ends the app when the copy has its place and nobody has seen it, and opens it
 * again at once, while the engine may still be ending. It has to ask again.
 */
export async function stopUnseen(name, started, isOpening, button) {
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

/** Right before the app looks for space again. */
export const sayDisk = () =>
  say(
    diskLine({
      type: () => statfsSync(ours).type,
      isSame: () => statSync(theirs).dev === statSync(ours).dev,
      freeBytes,
    })
  );

/** Waits for the whole copy and compares it with Lumen's own data. */
export async function finishes(name, started, earlier = tracesOf(theirs)) {
  const isSaid = await started.copyEnds(earlier);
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
export async function sessionIn(root) {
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
export const CHOICES = [
  ['lumen.textSize', '110'],
  ['lumen.review', 'off'],
];
export const choose = (session, [key, value]) =>
  call(session, 'PATCH', 'preferences', { [key]: value });
export const choicesIn = async (session) =>
  (await call(session, 'GET', 'preferences')).value ?? {};
/** What the page of Lumen in the app keeps in the browser. */
const browser = join(support, DATA_NAME, 'Partitions/lumen/Local Storage');
export const isInBrowser = ([key]) =>
  filesIn(browser).some((path) => readFileSync(path).includes(key));

/** An AI key for the first provider, as Lumen's page saves it. */
export const enterKey = (session, label) =>
  call(session, 'POST', 'keys/openai/slots', {
    label,
    value: `made-up-${randomBytes(12).toString('hex')}`,
  });
export const hasKey = async (session) => {
  const { value } = await call(session, 'GET', 'keys');
  const found = value?.providers?.find(({ name }) => name === 'openai');
  if (!found) throw new Error('Lumen does not say which keys it has');
  return found.slots.some(({ set }) => set);
};
/** Whether work in the background may use the key. Null: there is no choice. */
export const inBackground = async (session) => {
  const { value } = await call(session, 'GET', 'keys');
  const found = value?.providers?.find(({ name }) => name === 'openai');
  return `${found?.background}`;
};
/** Lumen reads the key in use from the keychain, and sends it nowhere. */
export const readsKey = async (session) =>
  (await call(session, 'POST', 'keys/openai/allow')).status < 300;

/** Runs Lumen on a folder, without its window and without a keychain. */
export async function inLumen(work, root = theirs) {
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

/** Of 64 MB pieces. 64 are enough that a copy of it can be stopped. */
export function aLargeFile(pieces) {
  const piece = randomBytes(64 << 20);
  mkdirSync(join(theirs, 'uploads'), { recursive: true });
  const file = openSync(join(theirs, 'uploads/made-up.zip'), 'wx');
  for (let number = 0; number < pieces; number += 1) {
    piece.writeUInt32LE(number);
    writeSync(file, piece);
  }
  closeSync(file);
}

export const freeBytes = () => {
  const { bavail, bsize } = statfsSync(support);
  return bavail * bsize;
};
/**
 * A small disk of its own in the place where both apps keep their data. Nothing
 * else of the Mac runs out of space, and filling it takes a moment. The data of
 * both still lies on one APFS volume, so the app uses its rule for one disk. Once
 * the filling is gone, there is also room by its rule for two disks.
 */
export function smallDisk() {
  const image = join(folder, 'small.sparseimage');
  const kind = ['-type', 'SPARSE', '-fs', 'APFS', '-volname', 'small'];
  run('hdiutil', 'create', '-quiet', '-size', '7g', ...kind, image);
  const place = ['-nobrowse', '-owners', 'on', '-mountpoint', support];
  const earlier = statSync(support).dev;
  run('hdiutil', 'attach', '-quiet', ...place, image);
  const { dev, uid } = statSync(support);
  return dev !== earlier && uid === process.getuid();
}
export const noSmallDisk = () =>
  works('hdiutil', 'detach', '-quiet', '-force', support);
const filling = join(support, 'made-up-filling');
/** Really written, in pieces, down to what the app calls too little. */
export function fillDisk() {
  const piece = randomBytes(64 << 20);
  const file = openSync(filling, 'wx');
  try {
    for (let n = 0; n < 200 && freeBytes() > 400_000_000; n += 1) {
      writeSync(file, piece);
      fsyncSync(file);
    }
  } finally {
    closeSync(file);
  }
  return freeBytes() < 500_000_000;
}
export const emptyDisk = () => rmSync(filling);
/** Whether a copy of Lumen's data has room by both rules of the app. */
export const hasRoom = () =>
  freeBytes() >=
  spaceFor(
    filesIn(theirs).map((path) => ({
      name: basename(path),
      size: statSync(path).size,
    }))
  );

/** A keychain for this run only, so that the engine's own keys have a place. */
export const keychain = join(
  homedir(),
  'Library/Keychains/takeover-check.keychain-db'
);
export const SERVICE = 'com.tutur3u.lumen';
/** The names of the AI keys in there. The keys themselves are never asked for. */
export const keysThere = () =>
  run('security', 'dump-keychain', keychain)
    .split(/^keychain: /mu)
    .filter((entry) => entry.includes(`"svce"<blob>="${SERVICE}"`))
    .map((entry) => /"acct"<blob>="([^"\n]+)"/u.exec(entry)?.[1] ?? '')
    .filter((name) => name.includes(':openai'))
    .sort()
    .join('\n');
export function newKeychain() {
  const path = keychain;
  run('security', 'create-keychain', '-p', 'made-up', path);
  run('security', 'unlock-keychain', '-p', 'made-up', path);
  run('security', 'set-keychain-settings', path);
  run('security', 'list-keychains', '-d', 'user', '-s', path);
  run('security', 'default-keychain', '-d', 'user', '-s', path);
}

/** The kinds of the fields, for a comparison with what Lumen writes and reads. */
export function sayFields(name, path) {
  const fields = Object.entries(JSON.parse(readFileSync(path, 'utf8')));
  const kinds = fields.map(([field, value]) => {
    const known = /^[a-z]{1,12}$/u.test(field) ? field : 'other';
    return `${known}:${value === null ? 'null' : typeof value}`;
  });
  console.log(`FIELDS ${name} ${kinds.sort().join(' ')}`);
}
