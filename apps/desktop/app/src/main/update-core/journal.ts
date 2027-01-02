import { spawnSync } from 'node:child_process';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

// What an exchange has written down, and what the next start reads from it.

/** A build number, or it throws. */
export function buildOf(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9]\d{0,8}$/.test(value))
    throw new Error('Invalid build');
  return value;
}

export function directory(path: string, privateOnly = true) {
  const info = lstatSync(path);
  if (
    !info.isDirectory() ||
    info.uid !== process.getuid?.() ||
    info.mode & (privateOnly ? 0o077 : 0o022) ||
    realpathSync(path) !== path
  )
    throw new Error('Unsafe update directory');
  return info;
}

export function read(path: string): unknown {
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const info = fstatSync(fd);
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      info.nlink !== 1 ||
      info.mode & 0o077 ||
      info.size > 2048
    )
      throw new Error('Unsafe update record');
    return JSON.parse(readFileSync(fd, 'utf8'));
  } finally {
    closeSync(fd);
  }
}

/** An exchange that nobody confirmed: the last app still waits in the slot. */
export type Swap = {
  folder: string;
  before: string;
  after: string;
  oldHash: string;
  newHash: string;
  sha256: string;
  original: string;
  candidate: string;
  /** Only where the data of the app was copied: its folder, and the copy. */
  data?: string;
  kept?: string;
};

type Proof = { build: string; sha256: string };

const PLACE = /^\d{1,20}:\d{1,20}$/;
const HASH = /^[a-f0-9]{40}$/;
const DIGEST = /^[a-f0-9]{64}$/;

const isMissing = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

const placeOf = (path: string) => {
  const { dev, ino } = lstatSync(path, { bigint: true });
  return { dev, ino: String(ino) };
};
/** macOS may give the disk another number after a restart. A folder keeps its own. */
const inode = (place: string) => place.slice(place.indexOf(':') + 1);

/** The helper has written down that this very build works, and it is on the disk. */
export function isConfirmed(folder: string, { build, sha256 }: Proof): boolean {
  try {
    const found = read(join(folder, 'installed.json'));
    return isDeepStrictEqual(found, { build, sha256 });
  } catch {
    return false;
  }
}

/** Never ends if the helper is gone. The next start then goes back. */
export async function awaitConfirmed(
  folder: string,
  expected: Proof,
  pause: () => Promise<unknown> = () => delay(5_000, undefined, { ref: false })
): Promise<true> {
  while (!isConfirmed(folder, expected)) await pause();
  return true;
}

/** Null: no exchange that can go back. Throws if that can't be told. */
export function journal(folder: string): Swap | null {
  let found: unknown;
  try {
    found = read(join(folder, 'attempted'));
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  // A helper without a way back writes only the number of the build.
  if (typeof found === 'number') return null;
  const record = (found ?? {}) as Record<string, unknown>;
  const { v, before, after, oldHash, newHash, sha256, original, candidate } =
    record;
  const { data, kept } = record;
  const has = (value: unknown, form: RegExp): value is string =>
    typeof value === 'string' && form.test(value);
  if (
    v !== 1 ||
    !has(oldHash, HASH) ||
    !has(newHash, HASH) ||
    !has(sha256, DIGEST) ||
    !has(original, PLACE) ||
    !has(candidate, PLACE) ||
    (data !== undefined && !(has(data, PLACE) && has(kept, PLACE)))
  )
    throw new Error('Unreadable exchange');
  const builds = { before: buildOf(before), after: buildOf(after) };
  return {
    ...{ folder, ...builds, oldHash, newHash, sha256, original, candidate },
    ...(has(data, PLACE) && has(kept, PLACE) && { data, kept }),
  };
}

/**
 * Null: the app that runs belongs here. What is in place decides, and not a
 * record of the end, because a full disk or a power loss may have left none.
 * Throws if nobody can tell, and then nothing here may exchange an app.
 */
export function pendingSwap(
  root: string,
  live: string,
  app: string
): Swap | null {
  try {
    directory(root);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  const here = placeOf(live);
  let unclear: unknown = null;
  for (const name of readdirSync(root)) {
    if (!/^stage-[a-f0-9]{40}$/.test(name)) continue;
    const folder = join(root, name);
    try {
      directory(folder);
      const swap = journal(folder);
      if (!swap || here.ino !== inode(swap.candidate)) continue;
      if (isConfirmed(folder, { build: swap.after, sha256: swap.sha256 }))
        continue;
      const last = placeOf(join(folder, app));
      if (last.ino !== inode(swap.original) || last.dev !== here.dev)
        throw new Error('The last app is gone');
      // The way back compares both as they are numbered now.
      const { dev } = here;
      return {
        ...swap,
        original: `${dev}:${last.ino}`,
        candidate: `${dev}:${here.ino}`,
        ...(swap.data && { data: `${dev}:${inode(swap.data)}` }),
        ...(swap.kept && { kept: `${dev}:${inode(swap.kept)}` }),
      };
    } catch (error) {
      unclear = error;
    }
  }
  if (unclear) throw unclear;
  return null;
}

/**
 * A helper is exchanging the app right now, and nobody else may open it. It opens
 * the new one in a moment, or this one again. Only a helper that lives holds the
 * lock, so one that was killed keeps no app from opening.
 */
export function isUnderWay(root: string): boolean {
  try {
    return readdirSync(root).some((name) => {
      const folder = join(root, name);
      if (!/^stage-[a-f0-9]{40}$/.test(name)) return false;
      if (!existsSync(join(folder, 'working'))) return false;
      // 75: somebody else has it.
      const lock = ['-k', '-s', '-t', '0', join(folder, 'lock')];
      const asked = spawnSync('/usr/bin/lockf', [...lock, '/usr/bin/true']);
      return asked.status === 75;
    });
  } catch {
    return false;
  }
}

const PUT_OFF_MS = 15 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/**
 * An exchange that came to nothing closed the app for it. The app does that by
 * itself only after a while again, and later each time. A press never waits.
 */
export function isPutOff(folder: string, now = Date.now()): boolean {
  try {
    const { count, at } = read(join(folder, 'deferred.json')) as {
      count: number;
      at: number;
    };
    const wait = Math.min(PUT_OFF_MS * 2 ** (count - 1), DAY_MS);
    // A clock that was set back must not hold it for ever.
    return at <= now && now - at < wait;
  } catch {
    return false;
  }
}

/**
 * The new apps that were taken back or never put in place. Only where both
 * folders are the ones of that exchange, and the last app is the one that runs.
 */
export function leftCopies(root: string, live: string, app: string): Swap[] {
  // An exchange that is open, or that nobody can read, keeps every copy.
  if (pendingSwap(root, live, app)) return [];
  const here = placeOf(live);
  const left: Swap[] = [];
  for (const name of readdirSync(root)) {
    if (!/^stage-[a-f0-9]{40}$/.test(name)) continue;
    const folder = join(root, name);
    try {
      directory(folder);
      const swap = journal(folder);
      if (!swap || here.ino !== inode(swap.original)) continue;
      const copy = placeOf(join(folder, app));
      if (copy.ino !== inode(swap.candidate) || copy.dev !== here.dev) continue;
      const { dev } = here;
      left.push({
        ...swap,
        original: `${dev}:${here.ino}`,
        candidate: `${dev}:${copy.ino}`,
      });
    } catch {
      // Unreadable, or the copy is gone already.
    }
  }
  return left;
}

/** The new app says that it works. Only the helper confirms it. */
export function receipt(folder: string, nonce: string, build: string) {
  writeFileSync(join(folder, 'healthy-' + nonce), process.pid + ':' + build, {
    mode: 0o600,
    flag: 'wx',
  });
}
