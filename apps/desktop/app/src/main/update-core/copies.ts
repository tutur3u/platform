import { lstatSync, readdirSync, renameSync } from 'node:fs';
import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { flush, isThere } from '../this-mac/disk.ts';
import { directory, isConfirmed, journal, type Swap } from './journal.ts';

const SLOT = /^stage-[a-f0-9]{40}$/;
/** A copy that is being deleted. It may not be whole any more. */
const GOING = 'data.going';

/** Whether this very folder is the one with that number on record. */
function isPlace(path: string, place: string): boolean {
  const info = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return (
    info?.isDirectory() === true &&
    String(info.ino) === place.slice(place.indexOf(':') + 1)
  );
}

/** The exchanges in this folder that were confirmed, each with a copy. */
function confirmedIn(root: string): (Swap & { kept: string })[] {
  directory(root);
  return readdirSync(root).flatMap((name) => {
    if (!SLOT.test(name)) return [];
    const folder = join(root, name);
    try {
      directory(folder);
      const swap = journal(folder);
      const proof = swap && { build: swap.after, sha256: swap.sha256 };
      return swap?.kept && proof && isConfirmed(folder, proof)
        ? [{ ...swap, kept: swap.kept }]
        : [];
    } catch {
      // Whatever can't be read is left alone.
      return [];
    }
  });
}

/**
 * Deletes the copies of the data from before earlier updates, once the app that
 * runs came with a later one and that is confirmed. The copy from before this
 * last update stays, and so does each from an update that was taken back.
 *
 * The number of a folder on record decides, and not its name: a link, or a folder
 * that somebody has put there, is never touched. A copy gets another name before
 * the first file goes, so a part of one never passes for a whole one, and the
 * next start goes on with it.
 */
export async function clearCopies(
  root: string,
  live: string,
  remove = (path: string) => rm(path, { recursive: true })
): Promise<number> {
  const all = confirmedIn(root);
  const last = all.find(
    ({ folder, candidate, kept }) =>
      isPlace(live, candidate) && isPlace(join(folder, 'data'), kept)
  );
  if (!last) return 0;
  let cleared = 0;
  for (const { folder, after, kept } of all) {
    if (Number(after) >= Number(last.after)) continue;
    const going = join(folder, GOING);
    if (isPlace(join(folder, 'data'), kept) && !isThere(going)) {
      renameSync(join(folder, 'data'), going);
      flush(folder);
    }
    if (!isPlace(going, kept)) continue;
    try {
      await remove(going);
      cleared += 1;
    } catch {
      console.warn(
        '[updates] A copy could not be deleted. The next start tries'
      );
    }
  }
  return cleared;
}

/**
 * How many copies of the data from before an update are here, and the most room
 * that they take. A copy shares what hasn't changed with the data, so it is less.
 */
export async function copiesIn(
  root: string
): Promise<{ count: number; bytes: number }> {
  let [count, bytes] = [0, 0];
  const add = async (path: string): Promise<void> => {
    const info = await lstat(path);
    if (!info.isDirectory()) bytes += info.blocks * 512;
    else for (const one of await readdir(path)) await add(join(path, one));
  };
  if (!isThere(root)) return { count, bytes };
  for (const name of await readdir(root)) {
    const copy = join(root, name, 'data');
    if (!SLOT.test(name) || !isThere(copy)) continue;
    count += 1;
    await add(copy);
  }
  return { count, bytes };
}
