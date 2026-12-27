import { execFile } from 'node:child_process';
import { lstatSync, mkdirSync } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
async function exclude(folder: string) {
  const options = {
    timeout: 5000,
    maxBuffer: 4096,
    env: { LANG: 'C', LC_ALL: 'C' },
  };
  await run('/usr/bin/tmutil', ['addexclusion', folder], options);
  const { stdout } = await run(
    '/usr/bin/tmutil',
    ['isexcluded', folder],
    options
  );
  return /^\s*\[Excluded\]\s/.test(stdout);
}

/** Only the empty, private Val directory is marked. Never alter the app data root. */
export async function prepareSlotFolder(folder: string, protect = exclude) {
  try {
    mkdirSync(folder, { mode: 0o700, recursive: true });
    const before = lstatSync(folder);
    if (
      !before.isDirectory() ||
      before.uid !== process.getuid?.() ||
      (before.mode & 0o777) !== 0o700
    )
      return false;
    if (!(await protect(folder))) return false;
    const after = lstatSync(folder);
    return (
      before.dev === after.dev &&
      before.ino === after.ino &&
      before.mode === after.mode &&
      before.uid === after.uid
    );
  } catch {
    return false;
  }
}
