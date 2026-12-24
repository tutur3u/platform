import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { RAW_MAX_BYTES } from '../data/raw-types';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { checkFolder, listZip, skipped } from '../mind/files';
import { timeOf } from '../mind/moved-files';
import { secretName } from '../mind/secret-files';
import type { SourceFile, SourceTrouble } from './source-types';

interface Row { path: string; kind: 'folder' | 'zip'; root: string; source: string; size: number; mtime: number }
/** `bytes` only when they were asked for. */
interface Found { size: number; mtime: number; bytes?: Buffer; /** Where it really is, in a folder. */ real?: string }
/** A drive that went away can take minutes to say so. */
export const ANSWER_MS = 10_000;
/** A large file on a slow drive needs longer than a look at it. */
const READ_MS = 60_000;
const TROUBLES: readonly string[] = ['mind_missing', 'mind_no_access', 'data_size', 'data_file_invalid', 'mind_zip_locked', 'mind_no_answer'] satisfies SourceTrouble[];
const gone = () => new LumenError('mind_missing', 404);
const errno = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code;

/** Points at a file in Finder and opens nothing. A full path is never taken for an option. */
export const inFinder = (path: string) => ['/usr/bin/open', '-R', path];
const pointAt = async (path: string) => {
  const child = Bun.spawn(inFinder(path), { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' });
  if (await child.exited) throw new LumenError('file_not_shown', 502);
};

/** What the system said, as Lumen says it. Anything else is not known, so it is not passed on. */
function told(error: unknown): LumenError {
  if (error instanceof LumenError) return error;
  if (errno(error) === 'EACCES' || errno(error) === 'EPERM') return new LumenError('mind_no_access', 403);
  // ELOOP: a link was put where the file was. EISDIR, ENXIO and EOPNOTSUPP: a folder, a pipe or a socket was.
  return ['ENOENT', 'ENOTDIR', 'ELOOP', 'ENXIO', 'EISDIR', 'EOPNOTSUPP', 'ENOTSUP'].includes(errno(error) ?? '') ? gone() : new LumenError('data_file_invalid');
}

/** A place inside a source as reading it noted it down: no way up or out, and nothing that reading passes over. */
function safe(path: string) {
  const parts = path.split('/');
  return !isAbsolute(path) && !/[\0\\]/.test(path) && !/^[a-z]:/i.test(path) && parts.every((part) => part && part !== '.' && part !== '..') && !skipped(path);
}

/** Opens one file of a connected folder. Nothing on the way to it may be a link, and what was opened must be what stands there. */
async function fromFolder(root: string, path: string, home: string, take: boolean): Promise<Found> {
  await checkFolder(root, home);
  const parts = path.split('/');
  let at = root;
  for (const part of parts.slice(0, -1)) {
    at = join(at, part);
    if (!(await lstat(at)).isDirectory()) throw gone();
  }
  const full = join(at, parts.at(-1)!);
  // Opened first and looked at afterwards, so nothing can be exchanged in between. Not waiting: a pipe in its place would never answer.
  const file = await open(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stats = await file.stat();
    if (!stats.isFile()) throw gone();
    // A folder on the way can be exchanged for a link between the look and the opening.
    const [top, real] = [await realpath(root), await realpath(full)];
    const way = relative(top, real);
    const [here, now] = [await lstat(full), await lstat(real)];
    if (!here.isFile() || here.dev !== stats.dev || here.ino !== stats.ino || !way || way === '..' || way.startsWith(`..${sep}`) || isAbsolute(way) || now.dev !== stats.dev || now.ino !== stats.ino) throw gone();
    if (stats.size > RAW_MAX_BYTES) throw new LumenError('data_size', 413);
    const found = { size: stats.size, mtime: Math.trunc(stats.mtimeMs), real };
    if (!take) return found;
    // It can grow while it is read, so the limit holds for what is taken, too.
    const bytes = Buffer.alloc(Math.min(stats.size, RAW_MAX_BYTES));
    let taken = 0;
    while (taken < bytes.length) {
      const { bytesRead } = await file.read(bytes, taken, bytes.length - taken, taken);
      if (!bytesRead) break;
      taken += bytesRead;
    }
    return { ...found, bytes: bytes.subarray(0, taken) };
  } finally {
    await file.close();
  }
}

async function fromZip(root: string, path: string): Promise<Found> {
  // Its reader holds everything else up while it reads, so the drive has to answer here first.
  const drive = await open(root, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stats = await drive.stat();
    if (!stats.isFile()) throw gone();
    // Not every system refuses a link when it opens one.
    const here = await lstat(root);
    if (!here.isFile() || here.dev !== stats.dev || here.ino !== stats.ino) throw gone();
    await drive.read(Buffer.alloc(1), 0, 1, 0);
  } finally { await drive.close(); }
  const file = listZip(root).files.find((item) => item.path === path);
  if (!file) throw gone();
  return { size: file.size, mtime: file.mtime, bytes: await file.read() };
}

/**
 * Gives up on a drive after `ms`. What was asked of it cannot be taken back, so until it answers nothing more is asked of
 * the same source, and no number of requests can hold Lumen up.
 */
export function answers(ms = ANSWER_MS) {
  const silent = new Set<string>();
  const late = () => new LumenError('mind_no_answer', 504);
  return async <T>(source: string, work: () => Promise<T>, most = ms): Promise<T> => {
    if (silent.has(source)) throw late();
    const running = work();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        silent.add(source);
        const back = () => silent.delete(source);
        running.then(back, back);
        reject(late());
      }, most);
    });
    try { return await Promise.race([running, over]); } finally { clearTimeout(timer); }
  };
}

/**
 * The file a record was read from, in a folder or zip that is still connected. Everything starts from the record: who asks
 * names no path. Files are only read, never changed.
 */
export class SourceFiles {
  private readonly answered = answers();
  constructor(private readonly store: Store, private readonly home: string, private readonly point: ((path: string) => Promise<void>) | undefined = process.platform === 'darwin' ? pointAt : undefined) {}

  /** The newest one, and one that is still there before one that is not. */
  private row(record: string): Row | null {
    const row = this.store.db.query(`SELECT f.path, f.size, f.mtime, s.kind, s.path AS root, s.name AS source FROM mind_files f
      JOIN mind_sources s ON s.id = f.source_id JOIN records r ON r.id = f.record_id JOIN collections c ON c.id = r.collection_id
      WHERE f.record_id = ? AND r.deleted = 0 AND c.deleted = 0 AND s.kind IN ('folder', 'zip')
      ORDER BY f.state = 'missing', f.updated_at DESC, f.path LIMIT 1`).get(record) as Row | null;
    return row && safe(row.path) ? row : null;
  }

  private async found(row: Row, take: boolean) {
    try {
      const found = await this.answered(row.root, () => row.kind === 'zip' ? fromZip(row.root, row.path) : fromFolder(row.root, row.path, this.home, take), take ? READ_MS : ANSWER_MS);
      if (!found.size) throw new LumenError('data_file_invalid');
      return found;
    } catch (error) { throw told(error); }
  }

  /** What can be shown of it, or why not. Null for a record that was not read from a connected source. */
  async about(record: string): Promise<SourceFile | null> {
    const row = this.row(record);
    if (!row) return null;
    const about = { name: row.path.split('/').at(-1)!, source: row.source };
    try {
      const { size, mtime } = await this.found(row, false);
      return { ...about, bytes: size, ...(this.finds(row) && { finder: true as const }), ...(size !== row.size || mtime !== timeOf(row.mtime)) && { changed: true } };
    } catch (error) {
      const { code } = error as LumenError;
      return { ...about, bytes: row.size, trouble: TROUBLES.includes(code) ? code as SourceTrouble : 'data_file_invalid' };
    }
  }

  private finds(row: Row) { return Boolean(this.point) && row.kind === 'folder'; }

  /** Shows the file at its place in Finder, after the same checks as for reading it. Nothing is opened, so no program starts. */
  async show(record: string) {
    const row = this.row(record);
    if (!row) throw new LumenError('not_found', 404);
    if (!this.finds(row)) throw new LumenError('data_file_format', 415);
    const { real } = await this.found(row, false);
    if (!real || !isAbsolute(real)) throw gone();
    await this.point!(real);
  }

  /** Whether the name of its file may mean passwords or keys: as the record says it, or as it was read. Its original then stays out. */
  closed(record: string) {
    const names = this.store.db.query(`SELECT json_extract(data, '$.path') AS path FROM records WHERE id = ?1 AND deleted = 0
      UNION SELECT path FROM mind_files WHERE record_id = ?1`).all(record) as { path: unknown }[];
    return names.some(({ path }) => typeof path === 'string' && secretName(path.replaceAll('\\', '/')));
  }

  /** Whether this is the file a record was made from, as far as it can be told: its name, and its size when it was read. */
  belongs(record: string, name: string, size: number) {
    const last = (path: string) => path.split(/[\\/]/).at(-1)!.normalize('NFC').toLowerCase();
    const path = this.store.getRecord(record).data.path;
    const row = this.store.db.query('SELECT size FROM mind_files WHERE record_id = ? ORDER BY updated_at DESC LIMIT 1').get(record) as { size: number } | null;
    if (typeof path !== 'string' || !path) return false;
    return row ? row.size === size && /\.[^.]*$/.exec(last(path))?.[0] === /\.[^.]*$/.exec(last(name))?.[0] : last(path) === last(name);
  }

  async read(record: string): Promise<{ name: string; bytes: Buffer }> {
    const row = this.row(record);
    if (!row) throw new LumenError('not_found', 404);
    const { bytes } = await this.found(row, true);
    if (!bytes?.length) throw new LumenError('data_file_invalid');
    return { name: row.path.split('/').at(-1)!, bytes };
  }
}
