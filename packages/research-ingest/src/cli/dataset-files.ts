import { constants, type Stats } from 'node:fs';
import { type FileHandle, lstat, open, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { defaultIngestLimits } from '../types';

function isBelow(path: string, directory: string): boolean {
  const rel = relative(directory, path);
  return rel !== '' && !isAbsolute(rel) && rel.split(sep)[0] !== '..';
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * A dataset path part that could leave its directory: empty, `.`, `..`, one
 * holding a backslash (Windows path separator), or one holding a NUL byte or
 * ASCII control character (`0x00`–`0x1f`, `0x7f`).
 */
function unsafePart(part: string): boolean {
  return (
    part === '' ||
    part === '.' ||
    part === '..' ||
    part.includes('\\') ||
    hasControlChar(part)
  );
}

/**
 * Returns open flags that refuse final symlinks and avoid blocking on FIFOs.
 * Fails closed when `O_NOFOLLOW` is missing, `0`, `NaN`, non-integer, or
 * non-positive instead of falling back to `0`.
 */
export function safeReadFlags(
  fsConstants: {
    O_RDONLY: number;
    O_NOFOLLOW?: number;
    O_NONBLOCK?: number;
  } = constants
): number {
  if (
    typeof fsConstants.O_NOFOLLOW !== 'number' ||
    !Number.isInteger(fsConstants.O_NOFOLLOW) ||
    fsConstants.O_NOFOLLOW <= 0
  ) {
    throw new Error(
      'O_NOFOLLOW is unavailable on this platform; refusing unsafe local file open'
    );
  }
  return (
    fsConstants.O_RDONLY |
    fsConstants.O_NOFOLLOW |
    (fsConstants.O_NONBLOCK ?? 0)
  );
}

export function isNonRegularOpenError(
  error: unknown,
  platform: NodeJS.Platform = process.platform
): boolean {
  const err = error as NodeJS.ErrnoException | null | undefined;
  const code = err?.code;
  return (
    code === 'ELOOP' ||
    code === 'EOPNOTSUPP' ||
    code === 'ENXIO' ||
    code === 'EMLINK' ||
    code === 'EFTYPE' ||
    code === 'EISDIR' ||
    (platform === 'darwin' &&
      (err?.errno === -102 || code === 'Unknown system error -102'))
  );
}

function redactedFsError(
  label: string,
  relName: string,
  error: unknown
): TypeError & { code?: string } {
  const rawCode = (error as { code?: unknown } | null | undefined)?.code;
  const code =
    typeof rawCode === 'string' && /^[A-Z0-9_]+$/.test(rawCode)
      ? rawCode
      : undefined;
  const err = new TypeError(
    `Failed to read ${label} (${code ?? 'IO_ERROR'}): ${relName}`
  ) as TypeError & { code?: string };
  if (code) err.code = code;
  return err;
}

export class IngestFileLimitError extends RangeError {
  constructor(readonly byteSize: number) {
    super(`Ingest file exceeds read limit (${byteSize} bytes)`);
  }
}

async function readBoundedHandle(
  handle: FileHandle,
  info: Stats,
  maxBytes: number
): Promise<Uint8Array> {
  if (info.size > maxBytes) throw new IngestFileLimitError(info.size);
  const limit = maxBytes + 1;
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (length < limit) {
    const chunk = new Uint8Array(
      Math.min(limit - length, Math.max(info.size + 1 - length, 64 * 1024))
    );
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, length);
    if (bytesRead === 0) break;
    chunks.push(chunk.subarray(0, bytesRead));
    length += bytesRead;
  }
  if (length > maxBytes) throw new IngestFileLimitError(length);
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/**
 * Reads `relativePath` inside a generated dataset. Every `/`-separated part
 * must be a plain name. The file is opened once with O_NOFOLLOW, the open
 * handle must be a regular file, and the file's real path must stay inside
 * the dataset's real root and name that same file (lstat regular file with
 * matching device and inode), so a planted or swapped link cannot pull bytes
 * from outside it. The bytes come from that handle under a bounded read cap,
 * which leaves no window between the checks and the read.
 * With `area`, the path must also sit under `<root>/<area>`, lexically and by
 * real path, so a member read cannot reach truth/ or the manifest even
 * through a link inside the dataset.
 */
export async function readDatasetFile(
  root: string,
  relativePath: string,
  area?: string,
  maxBytes: number = defaultIngestLimits.maxFileBytes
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
  const flags = safeReadFlags();
  const realRootBeforeOpen = await realpath(root).catch((error: unknown) => {
    throw redactedFsError('dataset root', relativePath, error);
  });
  const realContainerBeforeOpen = area
    ? join(realRootBeforeOpen, area)
    : realRootBeforeOpen;
  const realParentBeforeOpen = await realpath(dirname(target)).catch(
    (error: unknown) => {
      throw redactedFsError('dataset file', relativePath, error);
    }
  );
  if (
    realParentBeforeOpen !== realContainerBeforeOpen &&
    !isBelow(realParentBeforeOpen, realContainerBeforeOpen)
  ) {
    throw escapes();
  }
  const handle = await open(target, flags).catch((error: unknown) => {
    if (isNonRegularOpenError(error)) throw notRegular();
    throw redactedFsError('dataset file', relativePath, error);
  });
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw notRegular();
    if (info.nlink > 1)
      throw new TypeError(
        `Dataset path has multiple hard links (hard links are refused): ${relativePath}`
      );
    const realRoot = await realpath(root).catch((error: unknown) => {
      throw redactedFsError('dataset root', relativePath, error);
    });
    if (realRoot !== realRootBeforeOpen) throw escapes();
    const real = await realpath(target).catch((error: unknown) => {
      throw redactedFsError('dataset file', relativePath, error);
    });
    if (!isBelow(real, area ? join(realRoot, area) : realRoot)) throw escapes();
    const named = await lstat(real).catch((error: unknown) => {
      throw redactedFsError('dataset file', relativePath, error);
    });
    if (
      !named.isFile() ||
      named.nlink > 1 ||
      named.dev !== info.dev ||
      named.ino !== info.ino
    )
      throw escapes();
    return Buffer.from(await readBoundedHandle(handle, info, maxBytes));
  } finally {
    await handle.close();
  }
}

/**
 * Reads one walked ingest file through a single O_NOFOLLOW|O_NONBLOCK handle.
 * Checks parent containment before open, verifies the open handle is a regular
 * file with nlink <= 1 whose dev/ino match the walk stat and whose real path
 * stays inside the real input root (verified via lstat), and enforces maxBytes
 * on both fstat().size and the actual bytes read.
 */
export async function readWalkedIngestFile(
  root: string,
  file: { path: string; name: string; dev: number; ino: number },
  maxBytes: number
): Promise<Uint8Array> {
  const flags = safeReadFlags();
  const realRootBeforeOpen = await realpath(root).catch((error: unknown) => {
    throw redactedFsError('ingest root', file.name, error);
  });
  const rootStat = await stat(realRootBeforeOpen).catch((error: unknown) => {
    throw redactedFsError('ingest root', file.name, error);
  });
  const isSingleFileRoot = rootStat.isFile();
  const escapes = () =>
    new TypeError(`Ingest path escapes the input root: ${file.name}`);
  const notRegular = () =>
    new TypeError(
      `Ingest path is not a regular file (symlinks are refused): ${file.name}`
    );

  if (!isSingleFileRoot) {
    const realParent = await realpath(dirname(file.path)).catch(
      (error: unknown) => {
        throw redactedFsError('ingest file', file.name, error);
      }
    );
    if (
      realParent !== realRootBeforeOpen &&
      !isBelow(realParent, realRootBeforeOpen)
    ) {
      throw escapes();
    }
  }

  const handle = await open(file.path, flags).catch((error: unknown) => {
    if (isNonRegularOpenError(error)) throw notRegular();
    throw redactedFsError('ingest file', file.name, error);
  });
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw notRegular();
    if (info.nlink > 1)
      throw new TypeError(
        `Ingest path has multiple hard links (hard links are refused): ${file.name}`
      );
    if (info.dev !== file.dev || info.ino !== file.ino)
      throw new TypeError(
        `Ingest file changed after directory walk: ${file.name}`
      );
    const realRoot = await realpath(root).catch((error: unknown) => {
      throw redactedFsError('ingest root', file.name, error);
    });
    if (realRoot !== realRootBeforeOpen) throw escapes();
    const realPath = await realpath(file.path).catch((error: unknown) => {
      throw redactedFsError('ingest file', file.name, error);
    });
    if (isSingleFileRoot) {
      if (realPath !== realRoot) throw escapes();
    } else if (!isBelow(realPath, realRoot)) {
      throw escapes();
    }
    const named = await lstat(realPath).catch((error: unknown) => {
      throw redactedFsError('ingest file', file.name, error);
    });
    if (
      !named.isFile() ||
      named.nlink > 1 ||
      named.dev !== info.dev ||
      named.ino !== info.ino
    )
      throw escapes();
    return await readBoundedHandle(handle, info, maxBytes);
  } finally {
    await handle.close();
  }
}

/**
 * Reads `<root>/manifest.json` if present through a single O_NOFOLLOW|O_NONBLOCK
 * handle with containment, regular-file, nlink <= 1, lstat dev/ino, and
 * maxBytes checks. Returns `null` only when the root is a single file or
 * `manifest.json` does not exist (`ENOENT`/`ENOTDIR`); every other failure
 * (symlink, FIFO, socket, hardlink, oversize, escape) fails closed with a
 * redacted error.
 */
export async function readOptionalManifest(
  root: string,
  maxBytes: number = defaultIngestLimits.maxFileBytes
): Promise<string | null> {
  const relName = 'manifest.json';
  const escapes = () =>
    new TypeError(`Ingest manifest escapes the input root: ${relName}`);
  const notRegular = () =>
    new TypeError(
      `Ingest manifest is not a regular file (symlinks are refused): ${relName}`
    );
  const flags = safeReadFlags();

  let realRootBeforeOpen: string;
  try {
    realRootBeforeOpen = await realpath(root);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw redactedFsError('ingest manifest', relName, error);
  }
  const rootStat = await stat(realRootBeforeOpen).catch((error: unknown) => {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw redactedFsError('ingest manifest', relName, error);
  });
  if (!rootStat || !rootStat.isDirectory()) return null;

  const target = join(root, relName);
  const realParentBeforeOpen = await realpath(dirname(target)).catch(
    (error: unknown) => {
      throw redactedFsError('ingest manifest', relName, error);
    }
  );
  if (realParentBeforeOpen !== realRootBeforeOpen) throw escapes();

  let handle: FileHandle;
  try {
    handle = await open(target, flags);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    if (isNonRegularOpenError(error)) throw notRegular();
    throw redactedFsError('ingest manifest', relName, error);
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw notRegular();
    if (info.nlink > 1)
      throw new TypeError(
        `Ingest manifest has multiple hard links (hard links are refused): ${relName}`
      );
    const realRoot = await realpath(root).catch((error: unknown) => {
      throw redactedFsError('ingest manifest', relName, error);
    });
    if (realRoot !== realRootBeforeOpen) throw escapes();
    const realPath = await realpath(target).catch((error: unknown) => {
      throw redactedFsError('ingest manifest', relName, error);
    });
    if (!isBelow(realPath, realRoot)) throw escapes();
    const named = await lstat(realPath).catch((error: unknown) => {
      throw redactedFsError('ingest manifest', relName, error);
    });
    if (
      !named.isFile() ||
      named.nlink > 1 ||
      named.dev !== info.dev ||
      named.ino !== info.ino
    )
      throw escapes();
    const bytes = await readBoundedHandle(handle, info, maxBytes);
    return Buffer.from(bytes).toString('utf8');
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
