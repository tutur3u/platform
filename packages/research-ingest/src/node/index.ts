import { randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  stat,
  unlink,
} from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type {
  BlobStore,
  Identity,
  PipelineFence,
  PipelineStore,
} from '@tuturuuu/research-core';
import { readBounded } from '../bounded-read';

/**
 * Returns a validated `O_NOFOLLOW` open flag, failing closed when the platform
 * lacks `O_NOFOLLOW` or supplies `0`, `NaN`, or a non-positive/non-integer value.
 */
export function requirePositiveNoFollow(
  fsConstants: { readonly O_NOFOLLOW?: number } = constants
): number {
  if (
    typeof fsConstants.O_NOFOLLOW !== 'number' ||
    !Number.isInteger(fsConstants.O_NOFOLLOW) ||
    fsConstants.O_NOFOLLOW <= 0
  ) {
    throw new Error(
      'O_NOFOLLOW is unavailable on this platform; refusing unsafe local blob open'
    );
  }
  return fsConstants.O_NOFOLLOW;
}

const keyPattern = /^[a-z]+(?:\/[A-Za-z0-9._-]+)+$/;
const projectPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

// Checked per call, not at import: a platform without O_NOFOLLOW can still
// load this module, and is refused before a blob or its folder is touched.
function blobReadFlags(): number {
  return (
    constants.O_RDONLY | requirePositiveNoFollow() | (constants.O_NONBLOCK ?? 0)
  );
}

function blobWriteFlags(): number {
  return (
    constants.O_CREAT |
    constants.O_EXCL |
    constants.O_WRONLY |
    requirePositiveNoFollow()
  );
}

/** True when `path` is strictly below `directory`. */
function isBelow(path: string, directory: string): boolean {
  const rel = relative(directory, path);
  return rel !== '' && !isAbsolute(rel) && rel.split(sep)[0] !== '..';
}

/** Builds a refusal error carrying only the relative blob key (never the absolute root). */
function invalidBlobError(
  relPath: string,
  code?: string
): TypeError & { code?: string } {
  const error = new TypeError(`Invalid local blob: ${relPath}`) as TypeError & {
    code?: string;
  };
  if (code) error.code = code;
  return error;
}

interface VerifiedDir {
  path: string;
  dev: number;
  ino: number;
}

/** Local immutable blob store for `ttr research` runs. Keys are validated; names from files never become paths. */
export class FileBlobStore implements BlobStore {
  constructor(private readonly root: string) {}

  private resolveParts(
    projectId: string,
    key: string
  ): { target: string; parentParts: string[]; relPath: string } {
    if (
      !projectPattern.test(projectId) ||
      !keyPattern.test(key) ||
      key.split('/').some((part) => part === '..' || part === '.')
    ) {
      throw new TypeError('Invalid local blob key');
    }
    const keyParts = key.split('/');
    const target = join(this.root, projectId, ...keyParts);
    if (!isBelow(target, join(this.root, projectId)))
      throw new TypeError('Invalid local blob key');
    return {
      target,
      parentParts: [projectId, ...keyParts.slice(0, -1)],
      relPath: `${projectId}/${key}`,
    };
  }

  /**
   * Walks every directory segment strictly below `this.root` using `lstat` so
   * symlinked project or parent folders are never followed. Allows `this.root`
   * itself (or OS ancestors such as `/tmp -> /private/tmp`) to be a symlink.
   */
  private async walkParents(
    parentParts: readonly string[],
    relPath: string,
    createMissing: boolean
  ): Promise<VerifiedDir[] | null> {
    try {
      const rootInfo = await stat(this.root);
      if (!rootInfo.isDirectory()) throw invalidBlobError(relPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        if (!createMissing) return null;
        try {
          await mkdir(this.root, { recursive: true, mode: 0o700 });
        } catch (mkdirError) {
          throw invalidBlobError(
            relPath,
            (mkdirError as NodeJS.ErrnoException).code
          );
        }
      } else if (error instanceof TypeError) {
        throw error;
      } else {
        throw invalidBlobError(relPath, (error as NodeJS.ErrnoException).code);
      }
    }

    const verified: VerifiedDir[] = [];
    let current = this.root;
    for (const part of parentParts) {
      current = join(current, part);
      let entry: Stats;
      try {
        entry = await lstat(current);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          if (!createMissing) return null;
          try {
            await mkdir(current, { mode: 0o700 });
          } catch (mkdirError) {
            if ((mkdirError as NodeJS.ErrnoException).code !== 'EEXIST') {
              throw invalidBlobError(
                relPath,
                (mkdirError as NodeJS.ErrnoException).code
              );
            }
          }
          try {
            entry = await lstat(current);
          } catch (lstatError) {
            throw invalidBlobError(
              relPath,
              (lstatError as NodeJS.ErrnoException).code
            );
          }
        } else {
          throw invalidBlobError(
            relPath,
            (error as NodeJS.ErrnoException).code
          );
        }
      }
      if (entry.isSymbolicLink()) throw invalidBlobError(relPath, 'ELOOP');
      if (!entry.isDirectory()) throw invalidBlobError(relPath);
      verified.push({ path: current, dev: entry.dev, ino: entry.ino });
    }
    return verified;
  }

  private async verifyParentInodes(
    verified: readonly VerifiedDir[],
    relPath: string
  ): Promise<void> {
    for (const dir of verified) {
      let current: Stats;
      try {
        current = await lstat(dir.path);
      } catch (error) {
        throw invalidBlobError(relPath, (error as NodeJS.ErrnoException).code);
      }
      if (current.isSymbolicLink()) throw invalidBlobError(relPath, 'ELOOP');
      if (
        !current.isDirectory() ||
        current.dev !== dir.dev ||
        current.ino !== dir.ino
      ) {
        throw invalidBlobError(relPath);
      }
    }
  }

  async put(projectId: string, key: string, bytes: Uint8Array): Promise<void> {
    const { target, parentParts, relPath } = this.resolveParts(projectId, key);
    const flags = blobWriteFlags();
    const verifiedParents = await this.walkParents(parentParts, relPath, true);
    if (!verifiedParents) throw invalidBlobError(relPath);

    try {
      const existing = await lstat(target);
      if (existing.isSymbolicLink()) throw invalidBlobError(relPath, 'ELOOP');
      if (!existing.isFile()) throw invalidBlobError(relPath);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        if (error instanceof TypeError) throw error;
        throw invalidBlobError(relPath, (error as NodeJS.ErrnoException).code);
      }
    }

    const temporary = `${target}.${randomUUID()}.tmp`;
    let handle: FileHandle;
    try {
      handle = await open(temporary, flags, 0o600);
    } catch (error) {
      throw invalidBlobError(relPath, (error as NodeJS.ErrnoException).code);
    }
    try {
      await handle.writeFile(bytes);
    } finally {
      await handle.close();
    }

    try {
      await this.verifyParentInodes(verifiedParents, relPath);
      await rename(temporary, target);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      if (error instanceof TypeError) throw error;
      throw invalidBlobError(relPath, (error as NodeJS.ErrnoException).code);
    }
  }

  async get(
    projectId: string,
    key: string,
    maxBytes: number
  ): Promise<Uint8Array | null> {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
      throw new RangeError('Invalid blob read limit');
    }
    const { target, parentParts, relPath } = this.resolveParts(projectId, key);
    const flags = blobReadFlags();
    const verifiedParents = await this.walkParents(parentParts, relPath, false);
    if (!verifiedParents) return null;

    let handle: FileHandle;
    try {
      handle = await open(target, flags);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return null;
      throw invalidBlobError(relPath, code);
    }
    // The size check and the read use one handle, and the read continues to
    // one byte past the limit, so a blob that grows after the check is
    // refused instead of being returned truncated or read beyond `maxBytes`.
    try {
      const info = await handle.stat();
      if (!info.isFile()) throw invalidBlobError(relPath);
      if (info.size > maxBytes) throw new RangeError('Blob exceeds read limit');

      await this.verifyParentInodes(verifiedParents, relPath);
      let targetInfo: Stats;
      try {
        targetInfo = await lstat(target);
      } catch (error) {
        throw invalidBlobError(relPath, (error as NodeJS.ErrnoException).code);
      }
      if (
        targetInfo.isSymbolicLink() ||
        targetInfo.dev !== info.dev ||
        targetInfo.ino !== info.ino
      ) {
        throw invalidBlobError(relPath);
      }

      const bytes = await readBounded(handle, info.size, maxBytes);
      if (bytes.length > maxBytes)
        throw new RangeError('Blob exceeds read limit');
      return bytes;
    } finally {
      await handle.close();
    }
  }
}

export class RandomIdentity implements Identity {
  next(): string {
    return randomUUID();
  }
}

/**
 * Wraps a pipeline store with an operator stop file: while `stopFile` exists the
 * fence reads as closed, so model-backed steps halt before their next call.
 */
export class StopFilePipelineStore implements PipelineStore {
  constructor(
    private readonly inner: PipelineStore,
    private readonly stopFile: string
  ) {}

  async getFence(projectId: string): Promise<PipelineFence | null> {
    const fence = await this.inner.getFence(projectId);
    try {
      await stat(this.stopFile);
      return fence ? { ...fence, enabled: false, remainingRuns: 0 } : fence;
    } catch {
      return fence;
    }
  }

  setFence: PipelineStore['setFence'] = (...args) =>
    this.inner.setFence(...args);
  reserve: PipelineStore['reserve'] = (...args) => this.inner.reserve(...args);
  getRun: PipelineStore['getRun'] = (...args) => this.inner.getRun(...args);
  claim: PipelineStore['claim'] = (...args) => this.inner.claim(...args);
  permit: PipelineStore['permit'] = (...args) => this.inner.permit(...args);
  permitDelivery: PipelineStore['permitDelivery'] = (...args) =>
    this.inner.permitDelivery(...args);
  confirmDelivery: PipelineStore['confirmDelivery'] = (...args) =>
    this.inner.confirmDelivery(...args);
  finish: PipelineStore['finish'] = (...args) => this.inner.finish(...args);
  abandon: PipelineStore['abandon'] = (...args) => this.inner.abandon(...args);
}

export interface WalkedFile {
  path: string;
  /** Path relative to the walk root, with forward slashes. */
  name: string;
  size: number;
  dev: number;
  ino: number;
}

/** Rethrows a walk error with the name below the walk root, never a full path. */
function refuseWalk(name: string): (error: unknown) => never {
  return (error) => {
    const raw = (error as { code?: unknown } | null | undefined)?.code;
    const code =
      typeof raw === 'string' && /^[A-Z0-9_]+$/.test(raw) ? raw : undefined;
    const refusal = new TypeError(
      `Failed to read ingest input (${code ?? 'IO_ERROR'})${name && `: ${name}`}`
    ) as TypeError & { code?: string };
    if (code) refusal.code = code;
    throw refusal;
  };
}

/** Lists regular files under a path, sorted. Symlinks are reported, never followed. */
export async function walkFiles(
  input: string,
  maxFiles: number
): Promise<{ files: WalkedFile[]; skipped: string[] }> {
  const root = resolve(input);
  const nameOf = (path: string) => relative(root, path).split(sep).join('/');
  const info = await lstat(root).catch(refuseWalk(''));
  if (info.isFile())
    return {
      files: [
        {
          path: root,
          name: root.split(sep).at(-1) ?? 'file',
          size: info.size,
          dev: info.dev,
          ino: info.ino,
        },
      ],
      skipped: [],
    };
  const files: WalkedFile[] = [];
  const skipped: string[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const directory = stack.pop() as string;
    const entries = await readdir(directory, { withFileTypes: true }).catch(
      refuseWalk(nameOf(directory))
    );
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const path = join(directory, entry.name);
      const name = nameOf(path);
      if (entry.isSymbolicLink()) skipped.push(`${name} (symlink)`);
      else if (entry.isDirectory()) stack.push(path);
      else if (entry.isFile()) {
        if (files.length >= maxFiles) {
          skipped.push(`${name} (file limit)`);
          continue;
        }
        const entryStat = await lstat(path).catch(refuseWalk(name));
        if (!entryStat.isFile()) {
          skipped.push(`${name} (not a regular file)`);
          continue;
        }
        files.push({
          path,
          name,
          size: entryStat.size,
          dev: entryStat.dev,
          ino: entryStat.ino,
        });
      } else skipped.push(`${name} (not a regular file)`);
    }
  }
  files.sort((a, b) => a.name.localeCompare(b.name));
  return { files, skipped };
}
