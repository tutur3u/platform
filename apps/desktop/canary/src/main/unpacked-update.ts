import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLE_ID } from './config.ts';

const MARK = 'com.apple.quarantine';
/** The installer unpacks each update into a new folder with this start. */
const UNPACKED = 'update.';

const run = (...args: string[]) =>
  spawnSync('/usr/bin/xattr', args, { encoding: 'utf8', timeout: 10_000 });

function isMarked(path: string, xattr: typeof run): boolean {
  const { status, stderr } = xattr('-p', MARK, path);
  if (status === 0) return true;
  if (stderr?.includes('No such xattr')) return false;
  throw new Error('The mark of the update can not be read');
}

/** The new app, as the installer noted it for the time after this app. */
function unpackedApp(folder: string): string {
  const noted = readFileSync(join(folder, 'ShipItState.plist'), 'utf8');
  const path = realpathSync(fileURLToPath(JSON.parse(noted).updateBundleURL));
  const place = dirname(path);
  if (
    dirname(place) !== realpathSync(folder) ||
    !basename(place).startsWith(UNPACKED) ||
    !path.endsWith('.app')
  )
    throw new Error('The update is not where it should be');
  return path;
}

/**
 * macOS marks what this app writes as a download, and so also the new app that
 * it unpacks. The installer takes the mark off everything inside, but not off
 * the app's own folder. macOS would then run the new app from a read-only copy,
 * which can not be updated again. Call this once macOS has found the update to
 * be ours. If it throws, nothing unpacked is left for the installer.
 */
export function unmarkUpdate(home: string, xattr = run): void {
  const folder = join(home, 'Library/Caches', `${BUNDLE_ID}.ShipIt`);
  try {
    const path = unpackedApp(folder);
    if (!isMarked(path, xattr)) return;
    xattr('-d', MARK, path);
    if (isMarked(path, xattr)) throw new Error('The update is still marked');
  } catch (error) {
    // The note stays: without it the installer would try again and again.
    for (const name of readdirSync(folder))
      if (name.startsWith(UNPACKED))
        rmSync(join(folder, name), { force: true, recursive: true });
    throw error;
  }
}
