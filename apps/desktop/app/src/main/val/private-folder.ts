import { lstatSync, mkdirSync } from 'node:fs';
import { outOfBackups } from '../out-of-backups.ts';

/** Only the empty, private Val directory is marked. Never alter the app data root. */
export async function prepareSlotFolder(
  folder: string,
  protect: (folder: string) => Promise<void> = outOfBackups
) {
  try {
    mkdirSync(folder, { mode: 0o700, recursive: true });
    const before = lstatSync(folder);
    if (
      !before.isDirectory() ||
      before.uid !== process.getuid?.() ||
      (before.mode & 0o777) !== 0o700
    )
      return false;
    await protect(folder);
    const after = lstatSync(folder);
    return (
      before.dev === after.dev &&
      before.ino === after.ino &&
      before.mode === after.mode &&
      before.uid === after.uid
    );
  } catch (error) {
    console.warn(
      '[Val] The folder of the key is not out of the backups:',
      error instanceof Error ? error.name : 'unknown'
    );
    return false;
  }
}
