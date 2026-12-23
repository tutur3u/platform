import { randomBytes } from 'node:crypto';
import { linkSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { LumenError } from '../errors';

export interface LockOptions {
  /** How long to wait for another writer, in milliseconds. */
  waitMs?: number;
  /** Test seams. */
  isAlive?: (pid: number) => boolean;
  /** Wall-clock milliseconds. Only for the times written into the lock and the ages reported. */
  now?: () => number;
  /** Milliseconds from any fixed point, never going backwards. The wait bound is measured with it. */
  monotonic?: () => number;
  /** Blocking pause, used only by the synchronous lock. */
  sleep?: (ms: number) => void;
  /** Non-blocking pause, used only by the asynchronous lock. */
  sleepAsync?: (ms: number) => Promise<void>;
  pid?: number;
  /** Written into the lock for whoever finds it: nothing its process started goes on without it. */
  alone?: boolean;
}

export const LOCK_WAIT_MS = 5000;
/** A holder this old is reported as possibly stuck. It is never taken over for that. */
export const LOCK_REPORT_AFTER_MS = 30_000;

interface Holder {
  pid: number;
  /** When the lock was taken. Null when the record has no usable time. */
  at: number | null;
  nonce: string;
  alone?: boolean;
}

/** The one error every failure to take the lock ends in. It always names the lock file. */
const busy = (path: string, detail?: string) =>
  new LumenError(
    'key_file_busy',
    503,
    detail ?? `Another Lumen process is changing the key file (lock: ${resolve(path)}). Nothing was changed.`
  );

const remedy = (path: string) =>
  `Check first that no Lumen process is running. If none is, remove ${resolve(path)}.`;

const pause = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function processIsAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // No permission to signal it means it exists.
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

type Reading = { state: 'absent' } | { state: 'unreadable' } | { state: 'held'; holder: Holder };

function inspect(path: string): Reading {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'absent' };
    return { state: 'unreadable' };
  }
  try {
    const parsed = JSON.parse(text) as Partial<Holder>;
    if (Number.isInteger(parsed.pid) && (parsed.pid as number) > 0 && typeof parsed.nonce === 'string') {
      const at = typeof parsed.at === 'number' && Number.isFinite(parsed.at) ? parsed.at : null;
      return { state: 'held', holder: { pid: parsed.pid as number, at, nonce: parsed.nonce } };
    }
  } catch {
    // Falls through: a lock that cannot be read is never taken over.
  }
  return { state: 'unreadable' };
}

/**
 * Creates the lock complete or not at all: the record is written to a private
 * temporary file, which is then hard-linked to the lock path. The link fails if
 * the path exists, so only one process can win, and no other process can ever
 * see a half-written lock.
 */
function create(path: string, holder: Holder) {
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(holder), { mode: 0o600, flag: 'wx' });
    linkSync(temporary, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    // Includes a filesystem without hard links: no lock can be taken there.
    throw busy(
      path,
      `The lock for the key file could not be created at ${resolve(path)}. This can be a filesystem without hard links. Nothing was changed.`
    );
  } finally {
    rmSync(temporary, { force: true });
  }
}

function releaseIfOwned(path: string, nonce: string) {
  const reading = inspect(path);
  if (reading.state === 'held' && reading.holder.nonce === nonce) rmSync(path, { force: true });
}

/** What a waiter that gives up says. Age and liveness are reported, never acted on. */
function describe(path: string, reading: Reading, options: Resolved) {
  if (reading.state === 'unreadable') {
    return `The lock for the key file (${resolve(path)}) cannot be read. ${remedy(path)} Nothing was changed.`;
  }
  if (reading.state === 'held') {
    if (!options.isAlive(reading.holder.pid)) {
      // Reported only. A process that looks gone is never a reason to remove its lock.
      return `The lock for the key file (${resolve(path)}) was left by a process (${reading.holder.pid}) that is no longer running. ${remedy(path)} Nothing was changed.`;
    }
    if (reading.holder.at !== null) {
      const age = options.now() - reading.holder.at;
      if (age > LOCK_REPORT_AFTER_MS) {
        return `Another Lumen process (${reading.holder.pid}) has been changing the key file for ${Math.round(age / 1000)} seconds (lock: ${resolve(path)}). If it is stuck, end it. Nothing was changed.`;
      }
    }
  }
  return undefined;
}

type Resolved = Required<LockOptions>;

// A referenced timer: while a change waits for the lock this timer may be the only pending
// work, and a runtime that does not count an unreferenced timer as pending work would end the
// process before the change settles. The wait is bounded, so it cannot keep a process alive.
const delay = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

function resolveOptions(given: LockOptions): Resolved {
  return {
    waitMs: given.waitMs ?? LOCK_WAIT_MS,
    isAlive: given.isAlive ?? processIsAlive,
    now: given.now ?? Date.now,
    monotonic: given.monotonic ?? (() => performance.now()),
    sleep: given.sleep ?? pause,
    sleepAsync: given.sleepAsync ?? delay,
    pid: given.pid ?? process.pid,
    alone: given.alone ?? false,
  };
}

const jitter = () => 10 + Math.floor(Math.random() * 30);
const newHolder = (options: Resolved): Holder => ({
  pid: options.pid,
  at: options.now(),
  nonce: randomBytes(8).toString('hex'),
  ...(options.alone && { alone: true }),
});

/**
 * The identity of a lock within this process: the same file reached by a relative or an
 * absolute path, with `.` or `..` parts, or through a linked folder, is one lock. Only for
 * bookkeeping in this process; the lock itself is a file, which is exclusive however it is named.
 */
function identity(path: string) {
  const absolute = resolve(path);
  try {
    return join(realpathSync(dirname(absolute)), basename(absolute));
  } catch {
    return absolute;
  }
}

/** Locks (by identity) that an asynchronous caller in this process holds while it awaits. */
const heldHere = new Set<string>();
/** The last turn waiting in line for each lock, among asynchronous callers in this process. */
const lines = new Map<string, Promise<void>>();

/**
 * Runs `run` while holding an exclusive lock on `path`, shared by every process
 * that uses the same key file. The lock names its holder's process id and start
 * time. Nothing ever takes a lock over: a lock left by a process that crashed is
 * removed by hand, as the error says, because no check that a lock is dead can be
 * made atomic with removing it. Waiting is bounded, measured on a monotonic clock,
 * and ends in a `key_file_busy` error, never in `run`.
 */
export function withFileLock<T>(path: string, run: () => T, given: LockOptions = {}): T {
  const options = resolveOptions(given);
  const mine = newHolder(options);
  const deadline = options.monotonic() + options.waitMs;
  const lock = identity(path);

  // The first attempt is immediate. Every later one is made only while the deadline has not
  // passed, so a holder that lets go during the last pause cannot let a late waiter in.
  for (let attempt = 0; ; attempt++) {
    if (attempt > 0 && options.monotonic() >= deadline) {
      throw busy(path, describe(path, inspect(path), options));
    }
    if (create(path, mine)) {
      // Taking a contended lock can itself end after the deadline. A caller that waited does
      // not run then, and the lock it just took is released.
      if (attempt > 0 && options.monotonic() >= deadline) {
        releaseIfOwned(path, mine.nonce);
        throw busy(path);
      }
      break;
    }
    // An asynchronous holder in this process only lets go when the event loop runs,
    // which waiting here would prevent.
    if (heldHere.has(lock)) throw busy(path, describe(path, inspect(path), options));
    options.sleep(jitter());
  }

  try {
    return run();
  } finally {
    releaseIfOwned(path, mine.nonce);
  }
}

/**
 * The same lock for a change that awaits, such as one that includes a keychain
 * call. The first attempt to take it is made before this function first awaits
 * (when no other asynchronous caller in this process is ahead), it is held until
 * `run` has settled, whether it resolved or rejected, and waiting never blocks
 * the event loop. Callers in this process go one at a time through a line, and
 * only the front of the line goes to the file; the time spent in line counts
 * towards the same bound.
 */
export async function withFileLockAsync<T>(path: string, run: () => Promise<T>, given: LockOptions = {}): Promise<T> {
  const options = resolveOptions(given);
  const deadline = options.monotonic() + options.waitMs;
  const lock = identity(path);
  const ahead = lines.get(lock);
  let leaveLine!: () => void;
  const turn = new Promise<void>((resolve) => {
    leaveLine = resolve;
  });
  const place = (ahead ?? Promise.resolve()).then(() => turn);
  lines.set(lock, place);

  try {
    if (ahead) {
      let reached = false;
      void ahead.then(() => {
        reached = true;
      });
      const timedOut = await Promise.race([
        ahead.then(() => false),
        options.sleepAsync(Math.max(0, deadline - options.monotonic())).then(() => true),
      ]);
      if (timedOut && !reached) throw busy(path);
      // Reaching the front of the line after the deadline is too late, however it came about.
      if (options.monotonic() >= deadline) throw busy(path);
    }

    const mine = newHolder(options);
    for (let attempt = 0; ; attempt++) {
      if (attempt > 0 && options.monotonic() >= deadline) {
        throw busy(path, describe(path, inspect(path), options));
      }
      if (create(path, mine)) {
        // The same recheck as in the synchronous lock; a caller that queued has waited too.
        if ((attempt > 0 || ahead) && options.monotonic() >= deadline) {
          releaseIfOwned(path, mine.nonce);
          throw busy(path);
        }
        break;
      }
      await options.sleepAsync(jitter());
    }

    heldHere.add(lock);
    try {
      return await run();
    } finally {
      heldHere.delete(lock);
      releaseIfOwned(path, mine.nonce);
    }
  } finally {
    leaveLine();
    if (lines.get(lock) === place) lines.delete(lock);
  }
}
