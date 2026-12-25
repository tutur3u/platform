import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const isWindows = process.platform === 'win32';
const isMac = process.platform === 'darwin';

/** A closely watched or busy computer can hold a new program for long. */
const START_LIMIT_MS = 120_000;
const POLL_MS = 100;
const ANSWER_LIMIT_MS = 30_000;
/** The guardian ends the engine by force after 2.5 seconds. */
const STOP_LIMIT_MS = 4_500;
/**
 * What the engine ends with when a folder that was used has lost its database.
 * Lumen 0.7.1 is the first to say it; an older one begins with an empty one.
 */
export const DATABASE_MISSING = 74;

export type Session = {
  origin: string;
  /** Goes to Lumen's own page and nowhere else, never to a log. */
  secret: string;
};

export type Engine = {
  /** Resolves once the engine answers. Rejects if it ends before. */
  ready: Promise<Session>;
  /** The code it ended with, whatever the reason. Null if there is none. */
  gone: Promise<number | null>;
  /** Ends the engine and everything it started, and a passing folder too. */
  stop(): Promise<void>;
};

export type EngineOptions = {
  /** Lumen's folder of this app. */
  folder: string;
  /** The engine's program. On Windows and Linux the guardian lies beside it. */
  program: string;
  /** False: the engine never reaches the keys or the folders of the person. */
  keychain: boolean;
  /** The folder is only for this one time. */
  passing?: boolean;
};

function privateFolder(path: string): string {
  mkdirSync(path, { recursive: true, mode: 0o700 });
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
  { folder, keychain }: Pick<EngineOptions, 'folder' | 'keychain'>,
  given: NodeJS.ProcessEnv = process.env
): Record<string, string> {
  const env: Record<string, string> = {};
  const temporary = join(folder, 'tmp');
  // Always said, or the engine would open the folder of a separate Lumen.
  env.LUMEN_HOME = join(folder, 'data');
  if (isMac) {
    // The engine's own guardian passes on these three and nothing else.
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
  if (!keychain) {
    env.LUMEN_KEYCHAIN = 'off';
    for (const name of isWindows
      ? ['USERPROFILE', 'APPDATA', 'LOCALAPPDATA']
      : ['HOME'])
      env[name] = folder;
  }
  return env;
}

type Note = { pid?: unknown; port?: unknown; open?: unknown };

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

/**
 * An engine whose guardian was killed would go on and keep the folder. Only a
 * process that runs our own program, on our own folder's note, is ended. On
 * Windows the system ends the engine together with its guardian.
 */
export function endLeftOver(
  home: string,
  program: string,
  pid = noteIn(home)?.pid
): void {
  if (isWindows) return;
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid < 2) return;
  const { stdout } = spawnSync(
    '/bin/ps',
    ['-ww', '-o', 'args=', '-p', String(pid)],
    {
      encoding: 'utf8',
      // Without it, ps writes the letters of other languages in another way.
      env: { LC_ALL: 'en_US.UTF-8' },
      timeout: 5_000,
    }
  );
  // The guardian on a Mac starts the program by the place it really has.
  let real = program;
  try {
    real = realpathSync(program);
  } catch {
    // The program is gone, for example after an update.
  }
  if (![program, real].some((it) => stdout?.startsWith(`${it} start --port `)))
    return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // It ended by itself in the meantime.
  }
}

/** Removes a folder that was only for one time, and an engine left in it. */
export async function throwAway(
  folder: string,
  program: string
): Promise<void> {
  endLeftOver(join(folder, 'data'), program);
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
  if (existsSync(to) || !existsSync(from)) return;
  privateFolder(to);
  for (const name of readdirSync(from))
    if (/^[0-9a-f]{64}\.zip$/.test(name))
      copyFileSync(
        join(from, name),
        join(to, name),
        constants.COPYFILE_FICLONE
      );
}

/** The answer must come from the engine we started, on the folder we named. */
async function connect(
  home: string,
  pid: number,
  ended: AbortSignal
): Promise<Session> {
  const until = Date.now() + START_LIMIT_MS;
  let note = noteIn(home);
  while (note?.pid !== pid || note.open !== false) {
    if (Date.now() > until) throw new Error('The engine did not start in time');
    await sleep(POLL_MS, undefined, { signal: ended });
    note = noteIn(home);
  }
  const { port } = note;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1_024)
    throw new Error('The engine named no port');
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
  const meta = (await (await ask({ 'x-lumen-token': secret })).json()) as {
    dataDir?: unknown;
  };
  if (
    typeof meta.dataDir !== 'string' ||
    realpathSync(meta.dataDir) !== realpathSync(home)
  )
    throw new Error('The engine opened another folder');
  return { origin, secret };
}

/** The engine's program reads settings from no folder of anybody's. */
const PLAIN = [`--config=${isWindows ? 'NUL' : '/dev/null'}`, '--no-env-file'];

export async function startEngine(options: EngineOptions): Promise<Engine> {
  const { folder, program, keychain, passing = false } = options;
  if (passing) await throwAway(folder, program);
  privateFolder(folder);
  const home = privateFolder(join(folder, 'data'));
  privateFolder(join(folder, 'tmp'));
  endLeftOver(home, program);
  giveSamples(home, program);
  const port = await ownPort(folder);
  const log = join(folder, 'engine.log');
  // Trying again is what people do first, so the last start is kept too.
  if (existsSync(log)) renameSync(log, join(folder, 'engine.previous.log'));
  const env = surroundings(options);
  // On a Mac the engine has a guardian of its own. Elsewhere ours is a file.
  const how = isMac
    ? ['desktop-guardian', String(port), keychain ? 'keychain' : 'off', log]
    : [
        ...PLAIN,
        join(dirname(program), 'guardian.cjs'),
        program,
        String(port),
        log,
      ];
  const guardian = spawn(program, how, {
    // It has to outlive the app for a moment.
    detached: true,
    windowsHide: true,
    // A settings file in the folder it starts in could change its code.
    cwd: isWindows ? join(env.SYSTEMROOT ?? '', 'System32') : '/',
    stdio: ['pipe', 'pipe', 'ignore'],
    env: isMac ? env : { ...env, BUN_BE_BUN: '1' },
  });
  guardian.stdin.on('error', () => {});
  const ended = new AbortController();
  const gone = new Promise<number | null>((resolve) => {
    guardian.once('error', () => resolve(null));
    guardian.once('exit', (code) => resolve(code));
  });
  void gone.then(() => {
    ended.abort();
    // Somebody ended the guardian alone, so nobody else ends the engine.
    // It may still be starting, without a note.
    endLeftOver(home, program, pid || undefined);
  });

  let pid = 0;
  const started = async () => {
    let line = '';
    for await (const part of guardian.stdout) {
      line += part;
      if (line.includes('\n')) break;
    }
    pid = Number(line.trim());
    if (!Number.isSafeInteger(pid) || pid < 2)
      throw new Error('The engine did not start');
    return connect(home, pid, ended.signal);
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
  const ready = started();
  ready.catch(() => void stop());
  return { ready, gone, stop };
}
