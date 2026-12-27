import { lstatSync } from 'node:fs';
import { join } from 'node:path';

/** Where Lumen keeps keys: a person may have chosen a file of Lumen's own. */
export type KeyPlace = 'keychain' | 'file';

/**
 * Where Lumen's engine puts a key now. While this file is there, it takes every
 * key, whatever is in it. Null if that can't be told.
 */
export function keyPlaceIn(folder: string): KeyPlace | null {
  const data = join(folder, 'data');
  try {
    lstatSync(data);
  } catch {
    return null;
  }
  try {
    lstatSync(join(data, 'secrets.json'));
    return 'file';
  } catch (error) {
    const isNotThere =
      error instanceof Error && 'code' in error && error.code === 'ENOENT';
    return isNotThere ? 'keychain' : null;
  }
}
