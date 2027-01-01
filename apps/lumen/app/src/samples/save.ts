import { createHash } from 'node:crypto';
import { type BigIntStats, constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rmdir, stat, statfs, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path';
import { LumenError } from '../errors';
import { windowsFolder } from '../system-programs';
import type { FoundFile } from '../mind/files';
import { inside } from './catalog';

/** A folder with the files of one pack. */
export interface SavedPack { name: string; files: readonly FoundFile[] }
/** Where it is now. `id` is the folder itself, so another one put in its place later is not taken for it. */
export interface SavedFolder { path: string; id: string }

/** How often another name is tried when something with that name is there. */
const TRIES = 1_000;
/** How often the finished folder is given its name, when something gets in the way each time. */
const NAMING = 5;
/** Kept free beyond the files themselves. */
const ROOM = 16 * 1024 * 1024;
const errno = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code ?? '';
const idOf = ({ dev, ino }: { dev: number | bigint; ino: number | bigint }) => `${dev}:${ino}`;
const within = (parent: string, child: string) => { const way = relative(parent, child); return way === '' || way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way); };

/** What the system said, in the words of Lumen. */
function told(error: unknown) {
  if (error instanceof LumenError) return error;
  const code = errno(error);
  if (code === 'ENOSPC' || code === 'EDQUOT') return new LumenError('sample_save_full', 507);
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return new LumenError('sample_save_denied', 403);
  if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ESTALE' || code === 'ENXIO') return new LumenError('sample_save_gone', 404);
  return new LumenError('sample_save_failed', 500);
}

/** A name that every system takes for a folder. */
export const folderName = (name: string) => name.normalize('NFC').replace(/\s*:\s+/g, ' - ').replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').trim() || 'Lumen';

/** Makes a folder that was not there. Whatever already has the name stays as it is, and the next free name is taken. */
async function fresh(parent: string, name: string) {
  for (let n = 1; n <= TRIES; n += 1) {
    const path = join(parent, n === 1 ? name : `${name} ${n}`);
    try { await mkdir(path); return path; } catch (error) { if (errno(error) !== 'EEXIST') throw error; }
  }
  throw new LumenError('sample_save_failed', 500);
}

/** What says which file or folder something is. `born` is when it was made, and 0 where a drive keeps no such time. */
export interface Mark { id: string; kind: 'folder' | 'file' | 'other'; born: bigint }
export type Marker = (now: BigIntStats) => Mark;
const markOf: Marker = (now) => ({ id: idOf(now), kind: now.isDirectory() ? 'folder' : now.isFile() ? 'file' : 'other', born: now.birthtimeNs });

const printOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Everything that was made here, in that order. A file is noted with the bytes that Lumen wrote into it. */
class Made {
  private readonly things = new Map<string, Mark & { size: bigint; print?: string }>();
  constructor(private readonly mark: Marker) {}
  has(path: string) { return this.things.has(path); }
  /** `written` is what goes into a file. When only its beginning is there yet, that is what is noted. */
  keep(path: string, now: BigIntStats, written?: Uint8Array) {
    this.things.set(path, { ...this.mark(now), size: now.size, print: written && printOf(written.subarray(0, Number(now.size))) });
  }
  async keepNow(path: string) { this.keep(path, await lstat(path, { bigint: true })); }
  /** Whether files can go on into it. A drive may round the time or keep none, so the time does not count here. */
  isFolder(path: string, now: BigIntStats) {
    const [then, here] = [this.things.get(path), this.mark(now)];
    return then?.id === here.id && then.kind === 'folder' && here.kind === 'folder';
  }
  /** Whether it is still there as it was made, and so is every folder on the way to it. */
  private async isHere(path: string) {
    for (let at = path, then = this.things.get(at); then; at = dirname(at), then = this.things.get(at)) {
      const now = await lstat(at, { bigint: true });
      const here = this.mark(now);
      if (here.id !== then.id || here.kind !== then.kind || (then.kind === 'folder' ? here.born !== then.born : now.size !== then.size)) return false;
    }
    return true;
  }
  private async holds(path: string, print?: string) {
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try { return printOf(await handle.readFile()) === print; } finally { await handle.close(); }
  }
  /** Takes away what was made here, the last first: a file while it holds just what Lumen wrote, a folder once it is empty. Everything else stays, and so do the folders it is in. */
  async takeAway() {
    for (const [path, { kind, print }] of [...this.things].reverse()) {
      try {
        if (!await this.isHere(path)) continue;
        if (kind === 'folder') await rmdir(path);
        // Reading takes a while, so it is looked at once more right before it goes.
        else if (await this.holds(path, print) && await this.isHere(path)) await unlink(path);
      } catch { /* What cannot be looked at or taken away stays. */ }
    }
  }
}
/** A folder that is gone is told as gone, and another one or a link in its place is not used. */
const sameFolder = async (made: Made, path: string) => { if (!made.isFolder(path, await lstat(path, { bigint: true }))) throw new LumenError('sample_save_failed', 500); };

/** Puts one file where nothing is yet. Every folder on the way, from `top` on, was made here and is still the same one. */
async function put(top: string, root: string, file: FoundFile, made: Made) {
  // The list was checked when the pack was opened. A path is checked again where it is used.
  if (!inside(file.path)) throw new LumenError('sample_missing', 404);
  // Read first, so the folders are looked at right before the file goes in.
  const bytes = await file.read();
  if (bytes.length !== file.size) throw new LumenError('sample_missing', 404);
  const parts = file.path.split('/');
  let folder = root;
  for (const path of new Set([top, root])) await sameFolder(made, path);
  for (const part of parts.slice(0, -1)) {
    folder = join(folder, part);
    if (!made.has(folder)) { await mkdir(folder); await made.keepNow(folder); }
    await sameFolder(made, folder);
  }
  const path = join(folder, parts.at(-1)!);
  if (!within(root, path)) throw new LumenError('sample_missing', 404);
  const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o644);
  try {
    const note = async () => { const now = await handle.stat({ bigint: true }); made.keep(path, now, bytes); return now.size; };
    await note();
    // Some drives number a file anew once something is in it, so it is noted again, also when only a part could be written.
    try { await handle.writeFile(bytes); } catch (error) { await note().catch(() => undefined); throw error; }
    if (await note() !== BigInt(bytes.length)) throw new LumenError('sample_save_failed', 500);
    // The day of a file belongs to its story. A drive that keeps no days still has the file.
    if (file.mtime > 0) await handle.utimes(new Date(), new Date(file.mtime)).catch(() => undefined);
  } finally { await handle.close(); }
}

/**
 * Unpacks packs into a new folder in the one the person chose. Until every file is in it, the folder has a name that says so,
 * and when that fails everything that was made is taken away again. Nothing of anybody else is changed.
 */
export async function savePacks({ chosen, name, unfinished, packs, own, move = rename, mark = markOf }: {
  /** What the window of the system gave back. No request names it. */
  chosen: string;
  name: string;
  /** The name while files are still missing. */
  unfinished: string;
  /** One pack fills the folder itself; several get a folder each. */
  packs: readonly SavedPack[];
  /** Lumen's own data, which nothing is saved into. */
  own: string;
  /** Replaced in tests: a drive with rules of its own. */
  move?: typeof rename;
  /** Replaced in tests: a drive with marks of its own. */
  mark?: Marker;
}): Promise<SavedFolder> {
  const made = new Made(mark);
  try {
    if (!isAbsolute(chosen)) throw new LumenError('sample_save_gone', 404);
    const parent = await realpath(chosen);
    const target = await stat(parent);
    if (!target.isDirectory()) throw new LumenError('sample_save_gone', 404);
    if (within(await realpath(own).catch(() => resolve(own)), parent)) throw new LumenError('sample_save_own');
    const size = packs.reduce((sum, { files }) => sum + files.reduce((all, file) => all + file.size, 0), 0);
    const room = await statfs(parent).catch(() => undefined);
    if (room && room.bavail * room.bsize < size + ROOM) throw new LumenError('sample_save_full', 507);

    const path = await fresh(parent, folderName(unfinished));
    await made.keepNow(path);
    for (const pack of packs) {
      const root = packs.length === 1 ? path : await fresh(path, folderName(pack.name));
      await made.keepNow(root);
      for (const file of pack.files) await put(path, root, file, made);
    }
    // The drive can be another one by now, and the folder too.
    const now = await lstat(path, { bigint: true }).catch(() => undefined);
    if (idOf(await stat(parent)) !== idOf(target) || !now || !made.isFolder(path, now)) throw new LumenError('sample_save_gone', 404);
    const taken = (error: unknown) => ['ENOTEMPTY', 'EEXIST'].includes(errno(error));
    for (let tries = 0; tries < NAMING; tries += 1) {
      // The free name is taken by an empty folder first. Renaming takes the place of an empty folder only, so files that came in between stay.
      const place = await fresh(parent, folderName(name));
      if (process.platform === 'win32') await rmdir(place);
      const finish = () => move(path, place).then(() => undefined, (error: unknown) => error);
      let error = await finish();
      // The empty folder never stays behind. Some drives let nothing take its place, so there the name is free for the second try.
      if (error && await rmdir(place).then(() => true, () => false) && taken(error)) error = await finish();
      if (taken(error)) continue;
      if (error) throw error;
      return { path: place, id: idOf(await lstat(place)) };
    }
    throw new LumenError('sample_save_failed', 500);
  } catch (error) {
    await made.takeAway();
    throw told(error);
  }
}

/** Shows a saved folder in the window of the system, once it is still the same folder. */
export async function showSaved({ path, id }: SavedFolder, run: (command: string[]) => Promise<number>, platform: NodeJS.Platform = process.platform) {
  const now = await lstat(path).catch(() => undefined);
  if (!now?.isDirectory() || idOf(now) !== id) throw new LumenError('sample_saved_moved', 404);
  // Explorer says 1 also when it worked.
  const exit = await run(platform === 'darwin' ? ['/usr/bin/open', '-R', path] : platform === 'win32' ? [win32.join(windowsFolder(), 'explorer.exe'), `/select,${path}`] : ['xdg-open', path]).catch(() => -1);
  if (exit !== 0 && platform !== 'win32') throw new LumenError('sample_show_failed', 500);
}
