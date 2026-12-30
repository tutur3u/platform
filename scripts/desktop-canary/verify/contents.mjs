import { open, readdir, readFile, readlink } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import { paths, pin, root, signingInput } from '../driver/bundle.mjs';

const MODULE = 'node_modules/better-sqlite3-multiple-ciphers';
/** The encrypted database's program, the only file of ours outside the archive. */
export const DATABASE_MODULE = `${MODULE}/prebuilds/darwin-arm64.node`;
/** Lumen's engine and the script that ends it with the app. */
export const ENGINE = 'Contents/Resources/lumen/lumen';
const GUARDIAN = 'Contents/Resources/lumen/guardian.cjs';
const ALLOWED = [
  'package.json',
  'dist/',
  'assets/',
  `${MODULE}/package.json`,
  `${MODULE}/LICENSE`,
  `${MODULE}/lib/`,
];
/** Opens the planner without our signature, for Tuturuuu (Dev) alone. */
const ONLY_DEV = 'dist/main/dev/';
const NEEDED = [
  'package.json',
  'dist/main/main.js',
  'dist/page/start.js',
  'dist/preload/preload.cjs',
  'dist/preload/this-mac.cjs',
  'assets/this-mac/this-mac.css',
  `${MODULE}/LICENSE`,
  `${MODULE}/lib/index.js`,
];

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
export async function assertFiles(
  app,
  { withoutEngine = false, receiver = false } = {}
) {
  const list = await readFile(
    new URL('./electron-files.txt', import.meta.url),
    'utf8'
  );
  const wanted = new Set([...list.trimEnd().split('\n'), ...OURS]);
  if (receiver && !withoutEngine) {
    wanted.add('Contents/Resources/updates/device.node');
    wanted.add('Contents/Resources/updates/age');
    wanted.add('Contents/Resources/updates/owner.json');
  }
  if (withoutEngine) wanted.delete(ENGINE);
  else if (pin) {
    signingInput(app);
    for (const name of paths) wanted.add(root + '/' + name);
  }
  const found = (await filesIn(app)).filter((path) => !OF_SIGNING.test(path));
  const extra = found.filter((path) => !wanted.has(path));
  if (extra.length)
    throw new Error(`Unexpected files in the app: ${extra.join(', ')}`);
  const missing = [...wanted].filter((path) => !found.includes(path));
  if (missing.length)
    throw new Error(`Missing in the app: ${missing.join(', ')}`);
}

/** Every file an archive names. Its list is JSON behind four 32-bit numbers. */
export async function archiveFiles(path) {
  const file = await open(path);
  try {
    const sizes = Buffer.alloc(16);
    await file.read(sizes, 0, 16, 0);
    const list = Buffer.alloc(sizes.readUInt32LE(12));
    await file.read(list, 0, list.length, 16);
    const walk = ({ files }, folder) =>
      Object.entries(files).flatMap(([name, entry]) =>
        entry.files
          ? walk(entry, `${folder}${name}/`)
          : [{ path: `${folder}${name}`, unpacked: entry.unpacked === true }]
      );
    return walk(JSON.parse(list.toString('utf8')), '');
  } finally {
    await file.close();
  }
}

/**
 * The archive and the folder beside it. The packager adds files by itself: C
 * sources, programs for other systems, JavaScript outside the archive, where
 * its checksum does not protect it.
 */
export async function assertContents(app, module = DATABASE_MODULE) {
  const resources = join(app, 'Contents/Resources');
  const files = await archiveFiles(join(resources, 'app.asar'));
  const beside = join(resources, 'app.asar.unpacked');
  const found = await filesIn(beside);
  const outside = files.filter(({ unpacked }) => unpacked);
  if (found.join() !== module || outside.map((f) => f.path).join() !== module)
    throw new Error(`Unexpected files beside the archive: ${found.join(', ')}`);
  const inside = files.filter((f) => !f.unpacked).map(({ path }) => path);
  const odd = inside.filter(
    (path) =>
      !ALLOWED.some((rule) =>
        rule.endsWith('/') ? path.startsWith(rule) : path === rule
      )
  );
  if (odd.length)
    throw new Error(`Unexpected files in the archive: ${odd.join(', ')}`);
  if (inside.some((path) => path.toLowerCase().startsWith(ONLY_DEV)))
    throw new Error('The archive holds what only Tuturuuu (Dev) may have');
  const missing = NEEDED.filter((path) => !inside.includes(path));
  if (missing.length)
    throw new Error(`Missing in the archive: ${missing.join(', ')}`);
}
