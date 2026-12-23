import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { RAW_MAX_BYTES } from '../data/raw-types';
import { LumenError } from '../errors';

export const SOURCE_LIMITS = { files: 5_000, depth: 24, entries: 200_000, directoryBytes: 64 * 1024 * 1024 } as const;

export interface FoundFile {
  path: string;
  size: number;
  mtime: number;
  read: () => Promise<Buffer>;
}

const SKIPPED_FOLDERS = new Set(['node_modules', '__pycache__', '__macosx', 'venv', 'target', 'dist', 'build', 'vendor', 'library', 'appdata']);
const PRIVATE_FILE = /(^|[._-])(id_(rsa|dsa|ecdsa|ed25519)|credentials?|secrets?|passwords?|service-account)([._-]|$)|\.(pem|key|p12|pfx|kdbx|keychain|env)$/i;

/** Hidden folders, caches and files that usually hold keys are never opened. */
export function skipped(path: string) {
  const parts = path.split(/[\\/]/);
  const name = parts.pop() ?? '';
  return parts.some((part) => part.startsWith('.') || SKIPPED_FOLDERS.has(part.toLowerCase()))
    || name.startsWith('.') || name.startsWith('~$') || PRIVATE_FILE.test(name);
}

const inside = (parent: string, child: string) => {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
};

/** A folder the user may connect: a real one, but not a whole disk, the home folder or Lumen's own data. */
export async function checkFolder(input: string, dataDir: string) {
  const path = resolve(input);
  if (!isAbsolute(input) || path === parse(path).root || inside(path, homedir())) throw new LumenError('mind_folder_wide');
  if (inside(path, resolve(dataDir)) || inside(resolve(dataDir), path)) throw new LumenError('mind_folder_own');
  const stats = await lstat(path).catch(() => null);
  if (!stats?.isDirectory()) throw new LumenError('mind_missing', 404);
  return path;
}

export async function walkFolder(root: string, signal: AbortSignal) {
  const files: FoundFile[] = [];
  let truncated = false;
  let seen = 0;
  const queue: { path: string; depth: number }[] = [{ path: root, depth: 0 }];
  for (let folder = queue.shift(); folder; folder = queue.shift()) {
    signal.throwIfAborted();
    // The root must be readable. A folder inside it that is not is passed over.
    const entries = await readdir(folder.path, { withFileTypes: true }).catch((error) => {
      if (folder!.path === root) throw new LumenError((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'mind_missing' : 'mind_no_access');
      return [];
    });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (++seen > SOURCE_LIMITS.entries) return { files, truncated: true };
      const full = join(folder.path, entry.name);
      const path = relative(root, full).split(sep).join('/');
      if (entry.isDirectory()) {
        if (folder.depth < SOURCE_LIMITS.depth && !skipped(`${path}/x`)) queue.push({ path: full, depth: folder.depth + 1 });
        continue;
      }
      // Links are never followed, so a source cannot reach outside its folder.
      if (!entry.isFile() || skipped(path)) continue;
      if (files.length >= SOURCE_LIMITS.files) { truncated = true; continue; }
      const stats = await lstat(full).catch(() => null);
      if (!stats?.isFile()) continue;
      files.push({ path, size: stats.size, mtime: Math.trunc(stats.mtimeMs), read: () => readFile(full) });
    }
  }
  return { files, truncated };
}

async function readFile(path: string) {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    if (size > RAW_MAX_BYTES) throw new LumenError('data_size', 413);
    return await file.readFile();
  } finally {
    await file.close();
  }
}

const dosTime = (date: number, time: number) =>
  new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime() || 0;

/** Lists a zip from its directory. Each entry is unpacked only when read, never past its stated size. */
export function listZip(path: string) {
  const at = (fd: number, position: number, length: number) => {
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const count = readSync(fd, buffer, read, length - read, position + read);
      if (!count) throw new LumenError('data_file_invalid');
      read += count;
    }
    return buffer;
  };
  const using = <T>(work: (fd: number, size: number) => T): T => {
    let fd: number;
    try { fd = openSync(path, 'r'); } catch { throw new LumenError('mind_missing', 404); }
    try { return work(fd, fstatSync(fd).size); } finally { closeSync(fd); }
  };
  return using((fd, size) => {
    if (size < 22) throw new LumenError('data_file_invalid');
    const tail = at(fd, Math.max(0, size - 65_557), Math.min(size, 65_557));
    let end = tail.length - 22;
    while (end >= 0 && tail.readUInt32LE(end) !== 0x06054b50) end -= 1;
    if (end < 0) throw new LumenError('data_file_invalid');
    const count = tail.readUInt16LE(end + 10);
    const length = tail.readUInt32LE(end + 12);
    const start = tail.readUInt32LE(end + 16);
    if (count === 0xffff || start === 0xffffffff || length > SOURCE_LIMITS.directoryBytes) throw new LumenError('mind_zip_large', 413);
    if (start + length > size) throw new LumenError('data_file_invalid');
    const directory = at(fd, start, length);
    const files: FoundFile[] = [];
    let truncated = false;
    let offset = 0;
    for (let index = 0; index < count; index += 1) {
      if (offset + 46 > length || directory.readUInt32LE(offset) !== 0x02014b50) throw new LumenError('data_file_invalid');
      const flags = directory.readUInt16LE(offset + 8);
      const method = directory.readUInt16LE(offset + 10);
      const mtime = dosTime(directory.readUInt16LE(offset + 14), directory.readUInt16LE(offset + 12));
      const packed = directory.readUInt32LE(offset + 20);
      const unpacked = directory.readUInt32LE(offset + 24);
      const nameLength = directory.readUInt16LE(offset + 28);
      const local = directory.readUInt32LE(offset + 42);
      const name = directory.subarray(offset + 46, offset + 46 + nameLength).toString('utf8').replaceAll('\\', '/');
      offset += 46 + nameLength + directory.readUInt16LE(offset + 30) + directory.readUInt16LE(offset + 32);
      if (name.endsWith('/') || skipped(name)) continue;
      if (files.length >= SOURCE_LIMITS.files) { truncated = true; continue; }
      files.push({
        path: name.slice(0, 1_000), size: unpacked, mtime,
        read: async () => {
          if (unpacked > RAW_MAX_BYTES || packed > RAW_MAX_BYTES) throw new LumenError('data_size', 413);
          if (flags & 1) throw new LumenError('mind_zip_locked');
          if (method !== 0 && method !== 8) throw new LumenError('data_file_invalid');
          return using((file) => {
            const header = at(file, local, 30);
            if (header.readUInt32LE(0) !== 0x04034b50) throw new LumenError('data_file_invalid');
            const body = at(file, local + 30 + header.readUInt16LE(26) + header.readUInt16LE(28), packed);
            try {
              const bytes = method === 0 ? body : inflateRawSync(body, { maxOutputLength: Math.max(1, unpacked) });
              if (bytes.length !== unpacked) throw new LumenError('data_file_invalid');
              return bytes;
            } catch { throw new LumenError('data_file_invalid'); }
          });
        },
      });
    }
    return { files, truncated };
  });
}
