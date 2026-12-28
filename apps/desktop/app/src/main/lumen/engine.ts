import {
  admitsNativeService,
  nativeContract,
  readMetadata,
} from '../engine/contract.ts';
import { approveLaunch, spawnGuardian } from '../engine/verified-launch.ts';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const isWindows = process.platform === 'win32';
const isMac = process.platform === 'darwin';

/** A closely watched or busy computer can hold a new program for long. */
const START_LIMIT_MS = 120_000;
const POLL_MS = 100;
const ANSWER_LIMIT_MS = 30_000;
/** The guardian ends the engine by force after 2.5 seconds. */
const STOP_LIMIT_MS = 4_500;
/** Its last words may keep the guardian for a second after the engine. */
const LAST_WORDS_MS = 1_500;
/** A busy computer needs a moment for a program that is ended by force. */
const END_LIMIT_MS = 5_000;

export type Refusal = 'data-missing-or-damaged' | 'folder-is-a-link';
/** Why the engine opened nothing, by the number it ended with. */
const REFUSALS = new Map<number | null, Refusal>([
  [74, 'data-missing-or-damaged'],
]);

/** Nothing was changed. Only a person can help, so nobody starts it again. */
export class EngineRefused extends Error {
  readonly why: Refusal;
  constructor(why: Refusal) {
    super(why);
    this.why = why;
  }
}

export type Session = {
  origin: string;
  /** Goes to Lumen's own page and nowhere else, never to a log. */
  secret: string;
  /** What the running engine calls itself, for example 0.7.0. */
  version?: string;
  readonly contract?: unknown;
};

export type Engine = {
  /**
   * Resolves once the engine answers. Rejects if it ends before, with an
   * `EngineRefused` if it said why. `gone` resolves before that.
   */
  ready: Promise<Session>;
  /** Resolves when the engine is gone, whatever the reason. */
  gone: Promise<void>;
  /** Ends the engine and everything it started, and a passing folder too. */
  stop(): Promise<void>;
};

/** What the engine for the app's own pages has to say of itself. */
export type Contract = {
  /** The version and the format of its data. Null: a run from source. */
  native?: true;
  version: string | null;
  format: number | null;
};

export type EngineOptions = {
  /** Lumen's folder of this app. */
  folder: string;
  /** The engine's program. On Windows and Linux the guardian lies beside it. */
  program: string;
  identity?: string;
  approval?: {
    refused(): void;
    check(pid: number, parent: number): Promise<void>;
    current(): boolean;
  };
  /** False: the engine never reaches the keys or the folders of the person. */
  keychain: boolean;
  /**
   * The engine reaches no other computer. It hears this before its first line,
   * so its work in the background can't begin with another answer.
   */
  offline: boolean;
  /** The folder is only for this one time. */
  passing?: boolean;
  /** With it, any other engine is ended before anything is asked of it. */
  contract?: Contract | undefined;
};

const isThere = (path: string) =>
  lstatSync(path, { throwIfNoEntry: false }) !== undefined;

const isLink = (path: string): boolean =>
  Boolean(lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink());

/** Behind a link, all of this would happen somewhere else. */
function noLink(path: string): void {
  if (isLink(path)) throw new EngineRefused('folder-is-a-link');
}

/**
 * The same for every folder around it. Above the person's own folder the system
 * may have a link of its own, for example to another disk.
 */
function noLinkAround(path: string): void {
  let around = dirname(path);
  while (!isThere(around) && dirname(around) !== around)
    around = dirname(around);
  const home = homedir();
  const inside = relative(home, around);
  const isInside = !inside.startsWith('..') && !isAbsolute(inside);
  const wanted = isInside ? join(realpathSync(home), inside) : around;
  if (realpathSync(around) !== wanted)
    throw new EngineRefused('folder-is-a-link');
}

function privateFolder(path: string): string {
  noLink(path);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const { uid } = lstatSync(path);
  if (process.getuid && uid !== process.getuid())
    throw new Error('The folder belongs to somebody else');
  if (!isWindows) chmodSync(path, 0o700);
  return path;
}

function freePort(wanted: number): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(0));
    probe.listen(wanted, '127.0.0.1', () => {
      const address = probe.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

/**
 * Looks and layouts are kept for one address, so the engine keeps its port. If
 * another program has it now, a new one is chosen. Never a fixed number:
 * several of our apps may be open together.
 */
export async function ownPort(folder: string): Promise<number> {
  const file = join(folder, 'port');
  let saved = 0;
  try {
    saved = Number(readFileSync(file, 'utf8'));
  } catch {
    // The first start.
  }
  const isUsable =
    Number.isInteger(saved) && saved >= 49_152 && saved <= 65_535;
  if (isUsable && (await freePort(saved))) return saved;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const port = await freePort(
      49_152 + Math.floor(Math.random() * (65_536 - 49_152))
    );
    if (!port) continue;
    // Written beside it first, so it is there as a whole or not at all.
    const next = `${file}.new`;
    rmSync(next, { force: true });
    writeFileSync(next, String(port), { mode: 0o600, flag: 'wx' });
    renameSync(next, file);
    return port;
  }
  throw new Error('No free port');
}

/** Where the person's keys are, and the system's own window for a folder. */
const OF_THE_PERSON = [
  ...['HOME', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR'],
  ...['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_CURRENT_DESKTOP'],
  ...['XDG_CONFIG_HOME', 'XDG_DATA_HOME'],
];
/** These change what a program does, or belong to somebody else's account. */
const LEFT_OUT = [
  /^(?:NODE|ELECTRON|BUN|LUMEN)_/i,
  /_(?:KEY|TOKEN|SECRET|PASSWORD)$/i,
];
export const isLeftOut = (name: string): boolean =>
  LEFT_OUT.some((pattern) => pattern.test(name));

export function surroundings(
  {
    folder,
    keychain,
    offline,
  }: Pick<EngineOptions, 'folder' | 'keychain' | 'offline'>,
  given: NodeJS.ProcessEnv = process.env
): Record<string, string> {
  const env: Record<string, string> = {};
  const temporary = join(folder, 'tmp');
  // Always said, or the engine would open the folder of a separate Lumen.
  env.LUMEN_HOME = join(folder, 'data');
  // Never left open: a missing answer would mean that it may go online.
  const online = offline ? '1' : '0';
  if (isMac) {
    env.LUMEN_OFFLINE = online;
    // Beside it, the engine's own guardian passes on these three only.
    const home = keychain ? given.HOME : folder;
    if (home) env.HOME = home;
    env.TMPDIR = temporary;
    return env;
  }
  if (isWindows) {
    // PowerShell needs half a minute when some of the usual names are missing.
    // Windows doesn't tell PATH from Path, but this list would.
    for (const [name, value] of Object.entries(given))
      if (value && !isLeftOut(name)) env[name.toUpperCase()] = value;
    env.SYSTEMROOT ??= 'C:\\Windows';
    env.TEMP = temporary;
    env.TMP = temporary;
  } else {
    for (const name of ['LANG', ...(keychain ? OF_THE_PERSON : [])]) {
      const value = given[name];
      if (value) env[name] = value;
    }
    env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
    // Where Linux puts programs that a person installed for everybody.
    if (process.platform === 'linux') env.PATH = `/usr/local/bin:${env.PATH}`;
    env.TMPDIR = temporary;
  }
  env.LUMEN_OFFLINE = online;
  if (!keychain) {
    env.LUMEN_KEYCHAIN = 'off';
    for (const name of isWindows
      ? ['USERPROFILE', 'APPDATA', 'LOCALAPPDATA']
      : ['HOME'])
      env[name] = folder;
  }
  return env;
}

type Note = {
  pid?: unknown;
  startedAt?: unknown;
  port?: unknown;
  open?: unknown;
};

/** What the running engine says about itself. Null while it is not there. */
function noteIn(home: string): Note | null {
  try {
    const note: unknown = JSON.parse(
      readFileSync(join(home, 'lumen.pid'), 'utf8')
    );
    return note && typeof note === 'object' ? note : null;
  } catch {
    return null;
  }
}

/** Only the system's clear answer counts: no process has this number. */
function isFree(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** What runs under this number, and since when. Null: surely nothing does. */
function processAt(pid: number): { startedAt: string; args: string } | null {
  const { error, status, stdout } = spawnSync(
    '/bin/ps',
    ['-ww', '-o', 'lstart=', '-o', 'args=', '-p', String(pid)],
    { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' }, timeout: 5_000 }
  );
  if (error) throw error;
  if (status !== 0 && !stdout.trim() && isFree(pid)) return null;
  const [, time, args] =
    /^\s*(\w{3} +\w{3} +\d+ [\d:]{8} \d{4}) +(.+)/.exec(stdout) ?? [];
  const startedAt = Date.parse(`${time} UTC`);
  if (status !== 0 || !args || !Number.isFinite(startedAt))
    throw new Error('Nobody can say what runs under this number');
  return { startedAt: new Date(startedAt).toISOString(), args };
}

/** By its number and its place on the disk, whatever name it was opened by. */
function holds(pid: number, path: string): boolean {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file?.isFile() || file.nlink !== 1) return false;
  if (isMac) {
    const { error, status, stdout } = spawnSync(
      '/usr/sbin/lsof',
      ['-n', '-P', '-w', '-t', '-a', '-p', String(pid), path],
      { encoding: 'utf8', env: { LC_ALL: 'C' }, timeout: ANSWER_LIMIT_MS }
    );
    if (error) throw error;
    return status === 0 && stdout.trim() === String(pid);
  }
  const open = `/proc/${pid}/fd`;
  return readdirSync(open).some((name) => {
    const it = statSync(join(open, name), { throwIfNoEntry: false });
    return it?.dev === file.dev && it.ino === file.ino;
  });
}

/** Whether it is an engine of this program, by the way it was started. */
function isOurs(args: string, program: string): boolean {
  // The guardian on a Mac starts the program by the place it really has.
  let real = program;
  try {
    real = realpathSync(program);
  } catch {
    // The program is gone, for example after an update.
  }
  return [program, real].some(
    (it) =>
      args.startsWith(`${it} start --port `) ||
      args === `${it} verified-service`
  );
}

/** Ends it with all that it started. Throws if it's still there after that. */
async function endNow(
  pid: number,
  startedAt: string,
  program: string
): Promise<void> {
  const isThatOne = () => {
    const runs = processAt(pid);
    return runs?.startedAt === startedAt && isOurs(runs.args, program);
  };
  // Asked right before the signal: what was looked at before may have taken
  // long, and its number may be another one's by now.
  if (!isThatOne()) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // It ended by itself, or it may not be ended. The next lines tell.
  }
  const until = Date.now() + END_LIMIT_MS;
  while (isThatOne()) {
    if (Date.now() > until) throw new Error('An engine did not end');
    await sleep(POLL_MS);
  }
}

/**
 * An engine whose guardian was killed would go on and keep the folder. Its note
 * lies in this folder and names its number and the time it began. A number is
 * used again, and a note can come along with a copy of another folder. So only
 * the process that fits both, runs our own program and has this folder's own
 * database open is ended. Resolves when it's gone. Throws, and ends nothing, if
 * it can't be told whose engine it is. On Windows the system ends the engine
 * together with its guardian.
 */
export async function endLeftOver(
  home: string,
  program: string
): Promise<void> {
  if (isWindows) return;
  noLink(home);
  noLink(join(home, 'lumen.pid'));
  const { pid, startedAt } = noteIn(home) ?? {};
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid < 2) return;
  const runs = processAt(pid);
  if (!runs || !isOurs(runs.args, program)) return;
  if (typeof startedAt === 'string' && startedAt !== runs.startedAt) return;
  if (typeof startedAt !== 'string' || !holds(pid, join(home, 'lumen.db')))
    throw new Error('Nobody can say whose engine this is');
  await endNow(pid, startedAt, program);
}

/** Removes a folder that was only for one time, and an engine left in it. */
export async function throwAway(
  folder: string,
  program: string
): Promise<void> {
  noLinkAround(folder);
  noLink(folder);
  await endLeftOver(join(folder, 'data'), program);
  await rm(folder, { recursive: true, force: true, maxRetries: 5 });
}

/**
 * The samples lie beside the program. In a new folder the engine finds them as
 * if it had loaded them, and compares each with its own list of checksums. A
 * person who removes them later does not get them back.
 */
function giveSamples(home: string, program: string): void {
  const from = join(dirname(program), 'samples');
  const to = join(home, 'sample-packs');
  if (!existsSync(from)) return;
  privateFolder(to);
  for (const name of readdirSync(from))
    if (/^[0-9a-f]{64}\.zip$/.test(name))
      copyFileSync(
        join(from, name),
        join(to, name),
        constants.COPYFILE_FICLONE
      );
}

/**
 * An engine without pages says `desktopService: 1`. A version alone is not
 * enough: an older one with the same number served the whole of Lumen.
 * `background: false` says that it does nothing by itself, such as Autopilot:
 * this app has no switch for that, so nobody could stop it.
 */
const fits = (
  { version, format }: Contract,
  said: {
    version?: unknown;
    desktopService?: unknown;
    background?: unknown;
    format?: unknown;
  }
): boolean =>
  said.desktopService === 1 &&
  said.background === false &&
  typeof said.format === 'number' &&
  Number.isSafeInteger(said.format) &&
  (version === null || said.version === version) &&
  (format === null || said.format === format);

/** The answer must come from the engine we started, on the folder we named. */
async function connect(
  home: string,
  pid: number,
  { contract, offline, program, identity }: EngineOptions,
  ended: AbortSignal,
  /** Where the folder really was before the engine started. */
  real: string,
  expectedPort: number
): Promise<Session> {
  const until = Date.now() + START_LIMIT_MS;
  let note = noteIn(home);
  while (note?.pid !== pid || note.open !== false) {
    if (Date.now() > until) throw new Error('The engine did not start in time');
    await sleep(POLL_MS, undefined, { signal: ended });
    note = noteIn(home);
  }
  const { port } = note;
  if (
    port !== expectedPort ||
    port === 4747 ||
    expectedPort < 49152 ||
    expectedPort > 65535
  )
    throw new Error('The engine named an unexpected port');
  const origin = `http://127.0.0.1:${port}`;
  const secret = readFileSync(join(home, 'session-token'), 'utf8').trim();
  if (!/^[\w-]{43}$/.test(secret)) throw new Error('The engine has no secret');
  const ask = (headers: Record<string, string>) =>
    fetch(`${origin}/api/meta`, {
      headers,
      redirect: 'error',
      signal: AbortSignal.any([ended, AbortSignal.timeout(ANSWER_LIMIT_MS)]),
    });
  if ((await ask({})).status !== 401)
    throw new Error('The engine answers without its secret');
  const response = await ask({ 'x-lumen-token': secret });
  if (response.status !== 200) throw new Error('Engine authentication failed');
  const meta = readMetadata(await response.text());
  if (typeof meta.dataDir !== 'string' || realpathSync(meta.dataDir) !== real)
    throw new Error('The engine opened another folder');
  if (contract && !fits(contract, meta))
    throw new Error("This engine isn't the one that came with the app");
  if (contract?.native || Object.hasOwn(meta, 'contract')) {
    if (!admitsNativeService(meta, offline))
      throw new Error('Unsupported native service');
    // Object identity ties every request to this verified launch. Never
    // serialize the child, private profile or program into a page response.
    const session = { origin, secret, contract: nativeContract };
    Object.defineProperty(session, 'launch', {
      value: Object.freeze({ pid, home: real, program, offline, identity }),
    });
    return Object.freeze(session);
  }
  const { version } = meta;
  if (typeof version !== 'string' || !/^[\w.+-]{1,40}$/.test(version))
    throw new Error('The engine named no version');
  return Object.freeze({ origin, secret, version });
}

/**
 * Written once an engine has kept data here. Data that is gone after that is
 * for a person to look for: a new and empty one in its place would hide it. An
 * older version of the app wrote `used` when somebody opened Lumen.
 */
const KEPT = ['kept-data', 'used'] as const;
const wasUsed = (folder: string) =>
  KEPT.some((name) => isThere(join(folder, name)));
const dataIn = (folder: string) => join(folder, 'data/lumen.db');

/**
 * Whether there is a database with something in it. An empty one, or one that no
 * engine has set up yet, would look like a first start to the engine. Only asked
 * before the engine starts, while nobody has the file open.
 */
function holdsData(path: string): boolean {
  // Windows has no flag that refuses a link while opening.
  if (isWindows && isLink(path)) return false;
  let opened: number;
  try {
    opened = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
  } catch (error) {
    const { code = '' } = error as NodeJS.ErrnoException;
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(code)) return false;
    throw error;
  }
  const start = Buffer.alloc(100);
  try {
    const file = fstatSync(opened);
    if (!file.isFile() || file.nlink !== 1 || file.size < 100) return false;
    if (readSync(opened, start, 0, 100, 0) !== 100) return false;
  } finally {
    closeSync(opened);
  }
  if (start.toString('latin1', 0, 16) !== 'SQLite format 3\0') return false;
  // Its format, which every engine writes there. After a crash it can still
  // stand beside the file. Then the engine itself decides, and it is strict.
  if (start.readUInt32BE(60) !== 0) return true;
  const beside = lstatSync(`${path}-wal`, { throwIfNoEntry: false });
  return Boolean(beside?.size);
}

/** Writes nothing into a file that is there, and has it kept for good. */
const flushed = (path: string, how: 'wx' | 'r+' | 'r') => {
  const opened = openSync(path, how, 0o600);
  try {
    fsyncSync(opened);
  } finally {
    closeSync(opened);
  }
};

/**
 * Throws if it can't be kept for good. Without it, nobody would notice later
 * that the data is gone, so no page reaches the engine before. A note that is
 * there may be from a start that failed right here, so it's flushed again.
 */
function noteData(folder: string): void {
  if (!isThere(dataIn(folder)))
    throw new Error('The engine keeps no data here');
  const file = join(folder, KEPT[0]);
  noLink(file);
  flushed(file, isThere(file) ? 'r+' : 'wx');
  if (!isWindows) flushed(folder, 'r');
}

export async function startEngine(options: EngineOptions): Promise<Engine> {
  const { folder, program, keychain, passing = false } = options;
  noLinkAround(folder);
  noLink(folder);
  const home = join(folder, 'data');
  noLink(home);
  if (passing) await throwAway(folder, program);
  // It may still have the data open, so it goes before anybody looks at that.
  else await endLeftOver(home, program);
  const isUsed = wasUsed(folder);
  if (isUsed && !holdsData(dataIn(folder)))
    throw new EngineRefused('data-missing-or-damaged');
  privateFolder(folder);
  privateFolder(home);
  const real = realpathSync(home);
  privateFolder(join(folder, 'tmp'));
  // Only for a first start. Beside anything that is there already, for example
  // a part of a copy that somebody put back, nothing is added.
  if (!isUsed && !readdirSync(home).length) giveSamples(home, program);
  const port = await ownPort(folder);
  const log = join(folder, 'engine.log');
  // Trying again is what people do first, so the last start is kept too.
  // The link itself would move, if there is one, and not what it leads to.
  try {
    renameSync(log, join(folder, 'engine.previous.log'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  // The guardian finds a new file that only this person can read.
  writeFileSync(log, '', { flag: 'wx', mode: 0o600 });
  const env = surroundings(options);
  // On a Mac the engine has a guardian of its own. Elsewhere ours is a file.
  const gate = options.approval;
  if (options.identity && !gate) throw new Error('Missing engine verifier');
  if (gate && (!isMac || !gate.current())) throw new Error('Inactive session');
  const { guardian, scratch } = spawnGuardian(options, env, port, log);
  guardian.stdin.on('error', () => {});
  const ended = new AbortController();
  let code: number | null = null;
  const exited = new Promise<void>((resolve) => {
    guardian.once('error', () => resolve());
    guardian.once('exit', (number) => {
      code = number;
      resolve();
    });
  });
  const gone = exited.then(async () => {
    ended.abort();
    if (scratch)
      await rm(scratch, { recursive: true, force: true }).catch(() => {});
    // Somebody ended the guardian alone, so nobody else ends the engine. It may
    // still be starting, without a note. This one is ours: we started it.
    try {
      if (isWindows) return;
      if (!pid) return await endLeftOver(home, program);
      if (startedAt) return await endNow(pid, startedAt, program);
      const runs = processAt(pid);
      if (runs && isOurs(runs.args, program))
        throw new Error('Nobody can say whose engine this is');
    } catch {
      console.warn('[lumen] An engine may have been left behind');
    }
  });

  let pid = 0;
  let startedAt: string | undefined;
  const started = async () => {
    if (gate) {
      pid = await approveLaunch(
        guardian,
        {
          home: env.HOME ?? '',
          data: home,
          tmp: join(folder, 'tmp'),
          port,
          keychain,
        },
        gate.check,
        () => !ended.signal.aborted && gate.current(),
        () => {
          if (!ended.signal.aborted && !guardian.stdin.writableEnded) {
            gate.refused();
            void stop();
          }
        }
      );
    } else {
      let line = '';
      for await (const part of guardian.stdout) {
        line += part;
        if (line.includes('\n')) break;
      }
      pid = Number(line.trim());
      if (!Number.isSafeInteger(pid) || pid < 2)
        throw new Error('The engine did not start');
    }
    if (!isWindows) startedAt = processAt(pid)?.startedAt;
    const session = await connect(home, pid, options, ended.signal, real, port);
    if (!passing) noteData(folder);
    return session;
  };

  const force = () => {
    for (const id of [pid, guardian.pid]) {
      if (!id) continue;
      try {
        process.kill(isWindows ? id : -id, 'SIGKILL');
      } catch {
        // Gone already.
      }
    }
  };
  const stop = async () => {
    guardian.stdin.end();
    const late = setTimeout(force, STOP_LIMIT_MS);
    await gone;
    clearTimeout(late);
    // What can't be removed now goes at the next start.
    if (passing) await throwAway(folder, program).catch(() => {});
  };
  const ready = started().catch(async (error) => {
    // The engine is noticed to be gone a moment before its number is known.
    await Promise.race([gone, sleep(LAST_WORDS_MS)]);
    const why = REFUSALS.get(code);
    throw why ? new EngineRefused(why) : error;
  });
  ready.catch(() => void stop());
  return { ready, gone, stop };
}
