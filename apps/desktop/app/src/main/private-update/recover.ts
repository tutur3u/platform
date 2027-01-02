import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { type Armed, armed, READY_LIMIT_MS } from './armed.ts';
import { DISCARD, RECOVER } from './helper.ts';
import { build, ID, NAME, type Pin, requirement } from './policy.ts';
import { directory, read, run } from './stage.ts';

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
};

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
export function isConfirmed(
  folder: string,
  { build, sha256 }: Pick<Pin, 'build' | 'sha256'>
): boolean {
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
  expected: Pick<Pin, 'build' | 'sha256'>,
  pause: () => Promise<unknown> = () => delay(5_000, undefined, { ref: false })
): Promise<true> {
  while (!isConfirmed(folder, expected)) await pause();
  return true;
}

/** Null: no exchange that can go back. Throws if that can't be told. */
function journal(folder: string): Swap | null {
  let found: unknown;
  try {
    found = read(join(folder, 'attempted'));
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  // A helper without a way back writes only the number of the build.
  if (typeof found === 'number') return null;
  const { v, before, after, oldHash, newHash, sha256, original, candidate } =
    (found ?? {}) as Record<string, unknown>;
  const has = (value: unknown, form: RegExp): value is string =>
    typeof value === 'string' && form.test(value);
  if (
    v !== 1 ||
    !has(oldHash, HASH) ||
    !has(newHash, HASH) ||
    !has(sha256, DIGEST) ||
    !has(original, PLACE) ||
    !has(candidate, PLACE)
  )
    throw new Error('Unreadable exchange');
  const builds = { before: build(before), after: build(after) };
  return { folder, ...builds, oldHash, newHash, sha256, original, candidate };
}

/**
 * Null: the app that runs belongs here. What is in place decides, and not a
 * record of the end, because a full disk or a power loss may have left none.
 * Throws if nobody can tell, and then nothing here may exchange an app.
 */
export function pendingSwap(root: string, live: string): Swap | null {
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
      const last = placeOf(join(folder, NAME));
      if (last.ino !== inode(swap.original) || last.dev !== here.dev)
        throw new Error('The last app is gone');
      // The way back compares both as they are numbered now.
      const { dev } = here;
      return {
        ...swap,
        original: `${dev}:${last.ino}`,
        candidate: `${dev}:${here.ino}`,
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

export const recoverArgs = (live: string, swap: Swap, pid: number) => [
  ...['--disable-gems', '-e', RECOVER, '--'],
  ...[live, join(swap.folder, NAME), String(pid)],
  ...[requirement(ID, swap.oldHash), requirement(ID, swap.newHash)],
  ...[requirement(ID + '.engine'), swap.sha256],
  ...[swap.original, swap.candidate, swap.before, swap.after],
];

/** Rejects if the way back is not ready, and then the app has to stay. */
export function goBack(live: string, swap: Swap): Promise<Armed> {
  const child = spawn('/usr/bin/ruby', recoverArgs(live, swap, process.pid), {
    cwd: '/',
    detached: true,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: {
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      LC_ALL: 'en_US.UTF-8',
      PATH: '/usr/bin:/bin',
    },
  });
  return armed(child, READY_LIMIT_MS);
}

/**
 * The new apps that were taken back or never put in place. Only where both
 * folders are the ones of that exchange, and the last app is the one that runs.
 */
export function leftCopies(root: string, live: string): Swap[] {
  // An exchange that is open, or that nobody can read, keeps every copy.
  if (pendingSwap(root, live)) return [];
  const here = placeOf(live);
  const left: Swap[] = [];
  for (const name of readdirSync(root)) {
    if (!/^stage-[a-f0-9]{40}$/.test(name)) continue;
    const folder = join(root, name);
    try {
      directory(folder);
      const swap = journal(folder);
      if (!swap || here.ino !== inode(swap.original)) continue;
      const copy = placeOf(join(folder, NAME));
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

export const discardArgs = (live: string, swap: Swap) => [
  ...['--disable-gems', '-e', DISCARD, '--'],
  ...[live, join(swap.folder, NAME), String(process.pid)],
  ...[swap.original, swap.candidate, swap.after, swap.sha256],
];

/** A copy that can't be deleted now waits for the next start. */
export async function discardLeft(root: string, live: string): Promise<void> {
  try {
    for (const swap of leftCopies(root, live))
      await run('/usr/bin/ruby', discardArgs(live, swap));
  } catch {
    console.warn('[updates] An unused build is still on this Mac');
  }
}
