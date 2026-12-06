import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  stat,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type {
  BlobStore,
  Identity,
  PipelineFence,
  PipelineStore,
} from '@tuturuuu/research-core';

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
const blobReadFlags =
  constants.O_RDONLY |
  requirePositiveNoFollow(constants) |
  (constants.O_NONBLOCK ?? 0);

/** True when `path` is strictly below `directory`. */
function isBelow(path: string, directory: string): boolean {
  const rel = relative(directory, path);
  return rel !== '' && !isAbsolute(rel) && rel.split(sep)[0] !== '..';
}

/** Local immutable blob store for `ttr research` runs. Keys are validated; names from files never become paths. */
export class FileBlobStore implements BlobStore {
  constructor(private readonly root: string) {}

  private path(projectId: string, key: string): string {
    if (
      !projectPattern.test(projectId) ||
      !keyPattern.test(key) ||
      key.split('/').some((part) => part === '..' || part === '.')
    ) {
      throw new TypeError('Invalid local blob key');
    }
    const target = join(this.root, projectId, ...key.split('/'));
    if (!isBelow(target, join(this.root, projectId)))
      throw new TypeError('Invalid local blob key');
    return target;
  }

  async put(projectId: string, key: string, bytes: Uint8Array): Promise<void> {
    const target = this.path(projectId, key);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    try {
      await stat(target);
      return;
    } catch {
      // Not written yet.
    }
    const temporary = `${target}.${randomUUID()}.tmp`;
    const handle = await open(
      temporary,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
      0o600
    );
    try {
      await handle.writeFile(bytes);
    } finally {
      await handle.close();
    }
    await rename(temporary, target);
  }

  async get(
    projectId: string,
    key: string,
    maxBytes: number
  ): Promise<Uint8Array | null> {
    const target = this.path(projectId, key);
    let handle: FileHandle;
    try {
      handle = await open(target, blobReadFlags);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    // The size check and the read use one handle, and the read continues to
    // one byte past the limit, so a blob that grows after the check is
    // refused instead of being returned truncated or read beyond `maxBytes`.
    try {
      const info = await handle.stat();
      if (!info.isFile()) throw new TypeError('Invalid local blob');
      if (info.size > maxBytes) throw new RangeError('Blob exceeds read limit');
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
      if (length > maxBytes) throw new RangeError('Blob exceeds read limit');
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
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

/** Lists regular files under a path, sorted. Symlinks are reported, never followed. */
export async function walkFiles(
  input: string,
  maxFiles: number
): Promise<{ files: WalkedFile[]; skipped: string[] }> {
  const root = resolve(input);
  const info = await lstat(root);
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
    const entries = (await readdir(directory, { withFileTypes: true })).sort(
      (a, b) => a.name.localeCompare(b.name)
    );
    for (const entry of entries) {
      const path = join(directory, entry.name);
      const name = relative(root, path).split(sep).join('/');
      if (entry.isSymbolicLink()) skipped.push(`${name} (symlink)`);
      else if (entry.isDirectory()) stack.push(path);
      else if (entry.isFile()) {
        if (files.length >= maxFiles) {
          skipped.push(`${name} (file limit)`);
          continue;
        }
        const entryStat = await lstat(path);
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
