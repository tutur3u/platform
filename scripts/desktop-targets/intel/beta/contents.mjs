import { readdir, readFile, readlink } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const MODULE = 'node_modules/better-sqlite3-multiple-ciphers';
/** The encrypted database's program, the only file of ours outside the archive. */
export const DATABASE_MODULE = `${MODULE}/prebuilds/darwin-x64.node`;
/** Lumen's engine and the script that ends it with the app. */
export const ENGINE = 'Contents/Resources/lumen/lumen';
const GUARDIAN = 'Contents/Resources/lumen/guardian.cjs';
/** What we and the packager add to Electron's own files. */
const OURS = [
  'Contents/Resources/LICENSE.electron.txt',
  'Contents/Resources/LICENSES.chromium.html',
  'Contents/Resources/app.asar',
  `Contents/Resources/app.asar.unpacked/${DATABASE_MODULE}`,
  'Contents/Resources/icon.icns',
  ENGINE,
  GUARDIAN,
];
/** A signature adds the first of these to every bundle; Apple's ticket, one. */
const OF_SIGNING =
  /^Contents\/(?:Frameworks\/[^/]+\/(?:Versions\/A|Contents)\/)?_CodeSignature\/CodeResources$|^Contents\/CodeResources$/u;

/** Paths in a folder, without folders. A link also says where it leads. */
async function filesIn(folder) {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  const files = entries
    .filter((entry) => !entry.isDirectory())
    .map(async (entry) => {
      const path = join(entry.parentPath, entry.name);
      const name = relative(folder, path).split(sep).join('/');
      return entry.isSymbolicLink()
        ? `${name} -> ${await readlink(path)}`
        : name;
    });
  return Promise.all(files);
}

/**
 * The signer signs every program it finds, so an unexpected one would count as
 * ours. `electron-files.txt` lists the files of the Electron version in use,
 * without its icon and under our name. An update of Electron brings a new list.
 */
export async function assertFiles(app) {
  const list = await readFile(
    new URL('../../../desktop-nightly/electron-files.txt', import.meta.url),
    'utf8'
  );
  const wanted = new Set([
    ...list
      .replace(
        'v8_context_snapshot.arm64.bin',
        'v8_context_snapshot.x86_64.bin'
      )
      .trimEnd()
      .split('\n'),
    ...OURS,
  ]);
  const found = (await filesIn(app)).filter((path) => !OF_SIGNING.test(path));
  const extra = found.filter((path) => !wanted.has(path));
  if (extra.length)
    throw new Error(`Unexpected files in the app: ${extra.join(', ')}`);
  const missing = [...wanted].filter((path) => !found.includes(path));
  if (missing.length)
    throw new Error(`Missing in the app: ${missing.join(', ')}`);
}
