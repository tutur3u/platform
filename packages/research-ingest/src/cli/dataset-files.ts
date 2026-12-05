import { constants } from 'node:fs';
import { lstat, open, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

function isBelow(path: string, directory: string): boolean {
  const rel = relative(directory, path);
  return rel !== '' && !isAbsolute(rel) && rel.split(sep)[0] !== '..';
}

/**
 * A dataset path part that could leave its directory: empty, `.`, `..`, or
 * one holding a backslash, which Windows path handling treats as a separator
 * (`files/..\\truth\\held-out.json` would otherwise resolve into truth/).
 */
function unsafePart(part: string): boolean {
  return part === '' || part === '.' || part === '..' || part.includes('\\');
}

/** Opens without following a final symlink and without blocking on a FIFO. */
const readFlags =
  constants.O_RDONLY |
  (constants.O_NOFOLLOW ?? 0) |
  (constants.O_NONBLOCK ?? 0);

/**
 * Reads `relativePath` inside a generated dataset. Every `/`-separated part
 * must be a plain name. The file is opened once with O_NOFOLLOW, the open
 * handle must be a regular file, and the file's real path must stay inside
 * the dataset's real root and name that same file (device and inode), so a
 * planted or swapped link cannot pull bytes from outside it. The bytes come
 * from that handle, which leaves no window between the checks and the read.
 * With `area`, the path must also sit under `<root>/<area>`, lexically and by
 * real path, so a member read cannot reach truth/ or the manifest even
 * through a link inside the dataset.
 */
export async function readDatasetFile(
  root: string,
  relativePath: string,
  area?: string
): Promise<Buffer> {
  const parts = relativePath.split('/');
  const escapes = () =>
    new TypeError(`Dataset path escapes the dataset: ${relativePath}`);
  const notRegular = () =>
    new TypeError(
      `Dataset path is not a regular file (symlinks are refused): ${relativePath}`
    );
  if (parts.some(unsafePart)) throw escapes();
  const container = area ? join(root, area) : root;
  const target = resolve(root, ...parts);
  if (!isBelow(target, container)) throw escapes();
  const handle = await open(target, readFlags).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') throw notRegular();
    throw error;
  });
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw notRegular();
    const realRoot = await realpath(root);
    const real = await realpath(target);
    if (!isBelow(real, area ? join(realRoot, area) : realRoot)) throw escapes();
    const named = await stat(real);
    if (named.dev !== info.dev || named.ino !== info.ino) throw escapes();
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

/** Reads one manifest member: a plain path under files/, contained there. */
export async function readDatasetMember(
  root: string,
  path: string
): Promise<Buffer> {
  if (!isDatasetMember(path))
    throw new TypeError(
      `Manifest path is not a dataset file under files/: ${path}`
    );
  return readDatasetFile(root, path, 'files');
}

/**
 * Refuses `--data` unless it is one dataset directory: it holds
 * manifest.json and a truth/ directory itself. A parent of datasets (or any
 * other directory) is refused before any truth file is opened.
 */
export async function assertDatasetRoot(root: string): Promise<void> {
  const problem = `--data must be one dataset directory holding manifest.json and truth/ (a ttr research generate output), not its parent: ${root}`;
  try {
    const [manifest, truth] = await Promise.all([
      lstat(join(root, 'manifest.json')),
      lstat(join(root, 'truth')),
    ]);
    if (manifest.isFile() && truth.isDirectory()) return;
  } catch {
    // Reported below.
  }
  throw new TypeError(problem);
}

/**
 * A path part naming a truth directory. Letter case never matters, because
 * case-insensitive file systems (the macOS and Windows defaults) open
 * `Truth/` or `TRUTH/` as the same directory as `truth/`.
 */
export function isTruthName(part: string): boolean {
  return part.toLowerCase() === 'truth';
}

function isManifestName(part: string): boolean {
  return part.toLowerCase() === 'manifest.json';
}

/** A path, with either separator, ending in truth/held-out.json in any letter case. */
export function isHeldOutTruth(path: string): boolean {
  return /(?:^|[\\/])truth[\\/]held-out\.json$/i.test(path);
}

/** Whether a path names or sits inside a truth directory, with either separator. */
export function isInsideTruth(path: string): boolean {
  return path.split(/[\\/]/).some(isTruthName);
}

/** Dataset member files live under files/; truth and the manifest never do. */
export function isDatasetMember(path: string): boolean {
  const parts = path.split('/');
  return (
    parts.length > 1 &&
    parts[0] === 'files' &&
    !parts.some((part) => unsafePart(part) || isTruthName(part))
  );
}

/** The ingest root's own metadata: its manifest.json and anything under its truth/. */
export function isRootMetadata(name: string): boolean {
  const [first = '', ...rest] = name.split('/');
  return rest.length === 0 ? isManifestName(first) : isTruthName(first);
}

/**
 * Names, relative to an ingest root, of generated dataset metadata that is
 * never ingested: each dataset's manifest.json and truth/ files at any depth,
 * so pointing ingest at a parent of datasets cannot read held-out truth, and
 * any truth/held-out.json even without a manifest beside it. Names match in
 * any letter case.
 */
export function datasetMetadata(names: readonly string[]): Set<string> {
  const lower = names.map((name) => name.toLowerCase());
  const roots = lower
    .filter((name) => isManifestName(name.split('/').at(-1) ?? ''))
    .map((name) => name.slice(0, -'manifest.json'.length))
    .filter((prefix) =>
      lower.some((name) => name.startsWith(`${prefix}truth/`))
    );
  const metadata = new Set<string>();
  names.forEach((name, index) => {
    const folded = lower[index] ?? '';
    if (
      isHeldOutTruth(name) ||
      roots.some(
        (prefix) =>
          folded === `${prefix}manifest.json` ||
          folded.startsWith(`${prefix}truth/`)
      )
    )
      metadata.add(name);
  });
  return metadata;
}
