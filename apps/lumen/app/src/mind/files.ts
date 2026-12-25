import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { RAW_MAX_BYTES } from '../data/raw-types';
import { LumenError } from '../errors';
import { isCode } from '../data/code-types';
import { disk, markOf, numbered, OtherFile, zipMark } from './file-mark';
import { IGNORE_LIMITS } from './gitignore';
import { type CodePlaces, type LeftCode, ownCode } from './own-code';
import { hiddenFile, isProject, skippedFolder } from './passed-over';
import { secretName } from './secret-files';

/** `files`: documents of one source, and as many files with code. So code never takes the place of a document. */
export const SOURCE_LIMITS = { files: 5_000, depth: 24, entries: 200_000, directoryBytes: 64 * 1024 * 1024 } as const;

export interface FoundFile {
  path: string;
  size: number;
  mtime: number;
  /** Which file it is, whatever its name. `sure`: no other file can have the same. */
  mark?: () => string;
  sure?: boolean;
  /** Rejects with SourceAway when it is the whole source that cannot be reached, and with OtherFile when it has not this mark once it is open. */
  read: (mark?: string) => Promise<Buffer>;
  /** Whether the system lets Lumen open it now. */
  opens?: () => Promise<boolean>;
}

/** The folder or zip itself is not there or not allowed. That says nothing about the files it held. */
export class SourceAway extends LumenError {}
const errno = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code;
/** The system's answer when it does not let Lumen in, also for a folder the person has not allowed on a Mac. */
const denied = (error: unknown) => errno(error) === 'EACCES' || errno(error) === 'EPERM';
const away = (error?: unknown) => denied(error) ? new SourceAway('mind_no_access', 403) : new SourceAway('mind_missing', 404);

/** What looking through a source came to, also what was passed over. */
export interface Look {
  /** Folders looked through, the chosen one too. */
  folders: number;
  /** Files it holds, also those over the limit and those that stay closed because of their name. */
  files: number;
  /** Files of those that are over the limit, so they are not read. */
  over: number;
  /** Folders of programs, and hidden ones. */
  own: string[];
  /** Code in folders that programs made, and code that a .gitignore in the source leaves out. It is not among the files. */
  made: LeftCode;
  ignored: LeftCode;
  /** Every .gitignore that is too long to follow. */
  unfollowed: string[];
  /** Folders that could not be opened. */
  locked: string[];
  /** Folders too far down. */
  deep: string[];
  /** Files a zip holds more than once under one name. Only the last of each is read. */
  twice: string[];
  hidden: number;
  links: number;
  /** Something went away between being listed and being looked at, so this is not all there is. */
  changing: boolean;
}
export const newLook = (): Look => ({ folders: 0, files: 0, over: 0, own: [], made: { files: 0, folders: [] }, ignored: { files: 0, folders: [] }, unfollowed: [], locked: [], deep: [], twice: [], hidden: 0, links: 0, changing: false });

/** Hidden folders, caches and files whose name says that they may hold passwords or keys. */
export function skipped(path: string) {
  const parts = path.split(/[\\/]/);
  const name = parts.pop() ?? '';
  return parts.some(skippedFolder) || hiddenFile(name) || secretName(name);
}

/** Notes a hidden file, which is passed over, and says whether it is one. */
function passed(name: string, look: Look) {
  if (!hiddenFile(name)) return false;
  look.hidden += 1;
  return true;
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
  const stats = await lstat(path).catch((error) => { throw away(error); });
  if (!stats.isDirectory()) throw away();
  return path;
}

/** Files with code whose record is kept up to date, wherever they lie now. */
type Keep = ReadonlySet<string>;
/** Sorts out the code that nobody keeps for themselves, and notes how much that is. */
async function sortCode(paths: readonly string[], places: CodePlaces, look: Look, signal?: AbortSignal, keep?: Keep) {
  const { paths: own, ...left } = await ownCode(paths, places, signal, keep);
  Object.assign(look, left);
  return own;
}

/** `look` is filled on the way, so it can be shown before the end. */
export async function walkFolder(root: string, signal: AbortSignal, look = newLook(), keep?: Keep) {
  const files: FoundFile[] = [];
  let truncated = false;
  let seen = 0;
  let empty = false;
  const before = await lstat(root).catch((error) => { throw away(error); });
  /** A drive can go away at any moment, and may leave another, empty folder in its place. */
  const still = async () => {
    const now = await lstat(root).catch((error) => { throw away(error); });
    if (now.dev !== before.dev || now.ino !== before.ino) throw away();
  };
  /** The root must be readable. A folder inside it that is not is passed over. */
  const closed = (folder: string, error: unknown) => {
    if (errno(error) === 'ENOENT' && folder !== root) { look.changing = true; return null; }
    if (folder === root) throw away(error);
    const path = inSource(folder);
    if (!look.locked.some((outer) => `${path}/`.startsWith(`${outer}/`))) look.locked.push(path);
    return null;
  };
  const inSource = (full: string) => relative(root, full).split(sep).join('/');
  // Another disk can be mounted on a folder in it.
  const disks = new Map<number, boolean>();
  const add = async (full: string, path: string) => {
    // A folder can be listed and still not let Lumen near what it holds.
    const stats = await lstat(full).catch((error) => { if (errno(error) !== 'ENOENT') return closed(dirname(full), error); look.changing = true; return null; });
    if (!stats?.isFile()) return;
    look.files += 1;
    if (!disks.has(stats.dev)) disks.set(stats.dev, await disk.steady(dirname(full)));
    const steady = disks.get(stats.dev)!;
    files.push({
      path, size: stats.size, mtime: Math.trunc(stats.mtimeMs), mark: () => markOf(stats, steady), sure: numbered(stats, steady),
      read: (mark) => readFile(full, mark, steady).catch(async (error) => {
        if (error instanceof LumenError) throw error;
        await still();
        throw denied(error) ? new LumenError('mind_no_access', 403) : errno(error) === 'ENOENT' ? new LumenError('mind_missing', 404) : error;
      }),
      opens: () => open(full, 'r').then((file) => file.close()).then(() => true, () => false),
    });
  };
  const code: string[] = [], projects = new Set<string>(), lists = new Map<string, string | null>();
  let letters = 0;
  const queue: { path: string; depth: number }[] = [{ path: root, depth: 0 }];
  walk: for (let folder = queue.shift(); folder; folder = queue.shift()) {
    signal.throwIfAborted();
    const { path: at, depth } = folder;
    const entries = await readdir(at, { withFileTypes: true }).catch((error) => closed(at, error));
    if (!entries) continue;
    // A hidden file such as .DS_Store can be left where a drive was, and nobody sees it there.
    if (at === root) empty = entries.every((entry) => !entry.isDirectory() && hiddenFile(entry.name));
    look.folders += 1;
    if (isProject(entries.map((entry) => entry.name))) projects.add(inSource(at));
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (++seen > SOURCE_LIMITS.entries) { truncated = true; break walk; }
      const full = join(at, entry.name);
      const path = inSource(full);
      if (entry.isDirectory()) {
        if (skippedFolder(entry.name)) look.own.push(path);
        else if (depth >= SOURCE_LIMITS.depth) look.deep.push(path);
        else queue.push({ path: full, depth: depth + 1 });
        continue;
      }
      // Links are never followed, so a source cannot reach outside its folder.
      if (entry.isSymbolicLink()) look.links += 1;
      if (entry.isFile() && entry.name === '.gitignore') {
        const text = lists.size >= IGNORE_LIMITS.files || letters > IGNORE_LIMITS.all ? null : await readRules(full);
        letters += text?.length ?? 0;
        lists.set(inSource(at), text);
      }
      if (!entry.isFile() || passed(entry.name, look)) continue;
      if (isCode(entry.name)) { code.push(path); continue; }
      if (files.length >= SOURCE_LIMITS.files) { truncated = true; look.files += 1; look.over += 1; continue; }
      await add(full, path);
    }
  }
  const own = await sortCode(code, { projects, lists }, look, signal, keep);
  for (const path of own.slice(0, SOURCE_LIMITS.files)) { signal.throwIfAborted(); await add(join(root, path), path); }
  const over = Math.max(0, own.length - SOURCE_LIMITS.files);
  look.files += over;
  look.over += over;
  await still();
  return { files, truncated: truncated || over > 0, empty };
}

/** A .gitignore, or null when it is too long. One that cannot be read leaves nothing out. */
async function readRules(path: string) {
  const file = await open(path, 'r').catch(() => null);
  try {
    if (!file) return '';
    const { bytesRead, buffer } = await file.read(Buffer.alloc(IGNORE_LIMITS.bytes + 1), 0, IGNORE_LIMITS.bytes + 1, 0);
    return bytesRead > IGNORE_LIMITS.bytes ? null : buffer.toString('utf8', 0, bytesRead);
  } catch { return ''; } finally { await file?.close(); }
}

async function readFile(path: string, mark?: string, steady = false) {
  // Between the look and now another file, or a link to one, may have been put in its place.
  const file = await open(path, mark ? constants.O_RDONLY | constants.O_NOFOLLOW : 'r').catch((error) => { throw mark && errno(error) === 'ELOOP' ? new OtherFile() : error; });
  try {
    const stats = await file.stat();
    if (mark && markOf(stats, steady) !== mark) throw new OtherFile();
    const { size } = stats;
    if (size > RAW_MAX_BYTES) throw new LumenError('data_size', 413);
    return await file.readFile();
  } finally {
    await file.close();
  }
}

/** Which file is there now, for a yes that is given to it. */
export async function markAt(kind: string, root: string, path: string) {
  if (kind === 'zip') { try { return zipMark(statSync(root), disk.steadyNow(root)); } catch (error) { throw away(error); } }
  const full = join(root, path);
  const stats = await lstat(full).catch((error) => { throw away(error); });
  if (!stats.isFile()) throw away();
  return markOf(stats, await disk.steady(dirname(full)));
}

const dosTime = (date: number, time: number) =>
  new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime() || 0;

/** Lists a zip, by its path or from its bytes, with all its code. Each entry is unpacked only when read, never past its stated size. */
export function listZip(path: string | Buffer, look = newLook()) {
  const at = (fd: number | Buffer, position: number, length: number) => {
    if (typeof fd !== 'number') {
      if (position + length > fd.length) throw new LumenError('data_file_invalid');
      return fd.subarray(position, position + length);
    }
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const count = readSync(fd, buffer, read, length - read, position + read);
      if (!count) throw new LumenError('data_file_invalid');
      read += count;
    }
    return buffer;
  };
  const steady = typeof path === 'string' && disk.steadyNow(path);
  const using = <T>(work: (fd: number | Buffer, size: number, mark: () => string) => T): T => {
    if (typeof path !== 'string') return work(path, path.length, () => '');
    let fd: number;
    try { fd = openSync(path, 'r'); } catch (error) { throw away(error); }
    try { const stats = fstatSync(fd); return work(fd, stats.size, () => zipMark(stats, steady)); } finally { closeSync(fd); }
  };
  return using((fd, size, mark) => {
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
    const places = new Map<string, number>();
    const twice = new Set<string>();
    const folders = new Set(['']);
    const own = new Set<string>();
    const projects = new Set<string>(), rules = new Map<string, FoundFile | null>();
    let documents = 0;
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
      const parts = name.split('/');
      const file = parts.pop()!;
      const stop = parts.findIndex(skippedFolder);
      if (stop >= 0) { own.add(parts.slice(0, stop + 1).join('/')); continue; }
      parts.forEach((part, at) => {
        folders.add(parts.slice(0, at + 1).join('/'));
        if (part.includes('.') && isProject([part])) projects.add(parts.slice(0, at).join('/'));
      });
      const folder = parts.join('/');
      if (!projects.has(folder) && isProject([file])) projects.add(folder);
      const listed = file !== '.gitignore';
      if (!file || (passed(file, look) && listed)) continue;
      // A zip can hold one name twice. As when it is unpacked, the last one counts.
      const path = name.slice(0, 1_000);
      const place = places.get(path) ?? files.length;
      if (listed && place === files.length) {
        look.files += 1;
        if (!isCode(file) && ++documents > SOURCE_LIMITS.files) { truncated = true; look.over += 1; continue; }
      }
      const found: FoundFile = {
        path, size: unpacked, mtime, mark, sure: false,
        read: async (expected) => {
          if (unpacked > RAW_MAX_BYTES) throw new LumenError('data_size', 413);
          if (packed > RAW_MAX_BYTES) throw new LumenError('data_file_unpacks', 413);
          if (flags & 1) throw new LumenError('mind_zip_locked');
          if (method !== 0 && method !== 8) throw new LumenError('data_file_invalid');
          return using((file, _, now) => {
            if (expected && now() !== expected) throw new OtherFile();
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
      };
      // What takes more room packed than unpacked is no list that a program wrote.
      if (!listed) { rules.set(folder, Math.max(packed, unpacked) > IGNORE_LIMITS.bytes ? null : found); continue; }
      if (places.has(path)) twice.add(path);
      places.set(path, place);
      files[place] = found;
    }
    look.folders = folders.size;
    look.own = [...own];
    look.twice = [...twice];
    return { files, truncated, empty: false, projects, rules };
  });
}

/** Lists a zip as `walkFolder` lists a folder. */
export async function readZip(path: string, signal: AbortSignal, look = newLook(), keep?: Keep) {
  const { files, truncated, empty, projects, rules } = listZip(path, look);
  const lists = new Map<string, string | null>();
  let letters = 0;
  for (const [folder, list] of rules) {
    // One that is damaged leaves nothing out.
    const text = !list || lists.size >= IGNORE_LIMITS.files || letters > IGNORE_LIMITS.all ? null : await list.read().then((bytes) => bytes.toString('utf8'), () => '');
    letters += text?.length ?? 0;
    lists.set(folder, text);
  }
  const code = files.filter((file) => isCode(file.path)).map((file) => file.path);
  const own = await sortCode(code, { projects, lists }, look, signal, keep);
  const taken = new Set(own.slice(0, SOURCE_LIMITS.files));
  const over = own.length - taken.size;
  look.files -= code.length - own.length;
  look.over += over;
  return { files: files.filter((file) => !isCode(file.path) || taken.has(file.path)), truncated: truncated || over > 0, empty };
}
