import { lstat, readFile, realpath } from 'node:fs/promises';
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

/**
 * Reads `relativePath` inside a generated dataset. Every `/`-separated part
 * must be a plain name, and the file must be a regular file (not a symlink)
 * whose real path stays inside the dataset's real root, so a planted link
 * cannot pull bytes from outside it. With `area`, the path must also sit
 * under `<root>/<area>`, lexically and by real path, so a member read cannot
 * reach truth/ or the manifest even through a link inside the dataset.
 */
export async function readDatasetFile(
  root: string,
  relativePath: string,
  area?: string
): Promise<Buffer> {
  const parts = relativePath.split('/');
  if (parts.some(unsafePart))
    throw new TypeError(`Dataset path escapes the dataset: ${relativePath}`);
  const container = area ? join(root, area) : root;
  const target = resolve(root, ...parts);
  if (!isBelow(target, container))
    throw new TypeError(`Dataset path escapes the dataset: ${relativePath}`);
  const info = await lstat(target);
  if (!info.isFile())
    throw new TypeError(
      `Dataset path is not a regular file (symlinks are refused): ${relativePath}`
    );
  const realRoot = await realpath(root);
  if (!isBelow(await realpath(target), area ? join(realRoot, area) : realRoot))
    throw new TypeError(`Dataset path escapes the dataset: ${relativePath}`);
  return readFile(target);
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

/** Dataset member files live under files/; truth and the manifest never do. */
export function isDatasetMember(path: string): boolean {
  const parts = path.split('/');
  return parts.length > 1 && parts[0] === 'files' && !parts.some(unsafePart);
}

/**
 * Names, relative to an ingest root, of generated dataset metadata that is
 * never ingested: each dataset's manifest.json and truth/ files at any depth,
 * so pointing ingest at a parent of datasets cannot read held-out truth, and
 * any truth/held-out.json even without a manifest beside it.
 */
export function datasetMetadata(names: readonly string[]): Set<string> {
  const all = new Set(names);
  const roots = names
    .filter(
      (name) => name === 'manifest.json' || name.endsWith('/manifest.json')
    )
    .map((name) => name.slice(0, -'manifest.json'.length))
    .filter((prefix) =>
      names.some((name) => name.startsWith(`${prefix}truth/`))
    );
  const metadata = new Set<string>();
  for (const name of all) {
    if (/(?:^|\/)truth\/held-out\.json$/.test(name)) metadata.add(name);
    for (const prefix of roots)
      if (
        name === `${prefix}manifest.json` ||
        name.startsWith(`${prefix}truth/`)
      )
        metadata.add(name);
  }
  return metadata;
}
