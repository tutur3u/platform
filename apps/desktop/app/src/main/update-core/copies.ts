import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isThere } from '../this-mac/disk.ts';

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
    if (!/^stage-[a-f0-9]{40}$/.test(name) || !isThere(copy)) continue;
    count += 1;
    await add(copy);
  }
  return { count, bytes };
}
