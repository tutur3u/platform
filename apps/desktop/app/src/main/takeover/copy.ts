import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { flush } from '../this-mac/disk.ts';
import { pageSettings } from './choices.ts';
import {
  type Counts,
  compareDatabases,
  type PathChange,
  settleDatabase,
} from './databases.ts';
import {
  at,
  flushAll,
  isFile,
  isFolder,
  isHeld,
  isOldNote,
  isRunning,
  missingSpace,
  traces,
  twin,
  within,
} from './files.ts';
import { OF_MACOS, treatmentOf } from './names.ts';

/** Fixed codes: no path, name or text of a person. */
export type CopyFailure =
  | 'missing'
  | 'open'
  | 'too-old'
  | 'too-new'
  | 'full'
  | 'changed'
  | 'damaged'
  | 'unusual'
  | 'cancelled'
  /** An engine of this app still has its folder. */
  | 'busy'
  /** This app's own Lumen has files, but no database, and stays closed. */
  | 'lost'
  /** Nobody can tell what this app's own Lumen holds, so it stays closed. */
  | 'unread'
  | 'failed';

export class CopyError extends Error {
  readonly why: CopyFailure;
  constructor(why: CopyFailure) {
    super(why);
    this.why = why;
  }
}

export type Copied = Counts & {
  id: string;
  /** When the copy was made, in milliseconds. */
  at: number;
  projects: number;
  /** Projects in Lumen's bin that came along. */
  bin: number;
  files: number;
  /** Recordings. They stay in the old place, where their key is. */
  recordings: number;
  /** Projects of Lumen's list whose data was already gone there. */
  lost: number;
  /** Original files that were already gone or changed in Lumen. */
  originals: number;
  /** Things that nobody knows. They stay in the old place. */
  unknown: number;
};

/** Lies in every copy and says which one it is. */
export const COPY_MARK = 'copied.json';
/** The list of recordings, with how long the person wants to keep them. */
const VOICE_LIST = 'kept.json';
const PROJECT = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Downloaded programs and models can hold links to their own parts. */
const LINKED = ['models', 'runtimes'];
const BESIDE = ['', '-wal', '-journal'];

type Item = { path: string; mode: number; size: number; link?: string };
type Listing = {
  /** Folders with a database: '' is the data folder itself, the first project. */
  parts: string[];
  /** Projects that nobody has opened. Lumen has made only their folder. */
  unopened: string[];
  folders: Item[];
  files: Item[];
  voiceLists: string[];
  recordings: number;
  unknown: number;
};

/** What is copied, from names alone. A link that leads elsewhere is refused. */
function listing(home: string): Listing {
  const found: Listing = {
    parts: [],
    unopened: [],
    folders: [],
    files: [],
    voiceLists: [],
    recordings: 0,
    unknown: 0,
  };
  const add = (path: string, top: string) => {
    const info = at(join(home, path));
    if (!info) throw new CopyError('changed');
    const item = { path, mode: info.mode & 0o777, size: info.size };
    if (info.isDirectory()) {
      found.folders.push(item);
      for (const name of readdirSync(join(home, path)).sort()) {
        const isHalf = name.startsWith('.') || name.endsWith('.part');
        // Inside a program, a dot in front of a name means nothing.
        if (basename(top) === 'runtimes' || !isHalf) add(join(path, name), top);
      }
    } else if (info.isFile()) found.files.push(item);
    else {
      const isLink = info.isSymbolicLink() && LINKED.includes(basename(top));
      const link = isLink ? readlinkSync(join(home, path)) : undefined;
      if (link === undefined || isAbsolute(link))
        throw new CopyError('unusual');
      const target = resolve(home, dirname(path), link);
      if (!within(join(home, top), target)) throw new CopyError('unusual');
      found.files.push({ ...item, size: 0, link });
    }
  };
  const voice = (path: string) => {
    if (!isFolder(join(home, path))) throw new CopyError('unusual');
    const names = readdirSync(join(home, path));
    found.recordings += names.filter((n) => /\.(?:kept|sound)$/.test(n)).length;
    const list = join(path, VOICE_LIST);
    if (isFile(join(home, list))) found.voiceLists.push(list);
  };
  const look = (part: string) => {
    for (const name of readdirSync(join(home, part)).sort()) {
      const path = join(part, name);
      const treatment = treatmentOf(name);
      if (treatment === 'database') {
        for (const end of BESIDE)
          if (at(join(home, path + end))?.isFile() === false)
            throw new CopyError('unusual');
        found.parts.push(part);
      } else if (treatment === 'copied') add(path, path);
      else if (treatment === 'voice') voice(path);
      else if (!treatment || (treatment === 'projects' && part))
        found.unknown += 1;
    }
  };
  look('');
  const projects = join(home, 'projects');
  if (!at(projects)) return found;
  if (!isFolder(projects)) throw new CopyError('unusual');
  for (const name of readdirSync(projects).sort()) {
    const part = join('projects', name);
    if (PROJECT.test(name) && isFolder(join(home, part))) {
      const isEmpty = readdirSync(join(home, part)).every((inner) =>
        OF_MACOS.test(inner)
      );
      if (isEmpty) found.unopened.push(part);
      else look(part);
    } else if (!name.startsWith('.')) found.unknown += 1;
  }
  return found;
}

const SETTINGS = 'preferences.json';
const LOCK = 'lumen.instance.lock';
/** Whether a Lumen works in this folder. Unclear means yes. */
export function isInUse(home: string): boolean {
  return ['lumen.pid', LOCK].some((name) => {
    let text: string;
    try {
      text = readFileSync(join(home, name), 'utf8');
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== 'ENOENT';
    }
    try {
      const note = JSON.parse(text) as Record<string, unknown>;
      const { pid, startedAt, at: since, alone } = note;
      if (typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 1) {
        if (name !== LOCK) return isRunning(pid, startedAt);
        if (typeof since === 'number')
          return isHeld(pid, since, alone === true);
      }
    } catch {
      // Damaged. Only its age can say something.
    }
    return !isOldNote(join(home, name));
  });
}

function take(from: string, to: string): string {
  const hash = twin(from, to);
  if (!hash) throw new CopyError('changed');
  return hash;
}

function takeDatabase(from: string, to: string): void {
  for (const end of BESIDE)
    if (at(from + end)) {
      take(from + end, to + end);
      chmodSync(to + end, 0o600);
    }
}

/** The limit the person chose, without any recording. */
function emptyVoiceList(text: string): string {
  try {
    const { days, items } = JSON.parse(text) as Record<string, unknown>;
    if ((days === null || Number.isInteger(days)) && Array.isArray(items))
      return JSON.stringify({ days, items: [] });
  } catch {
    // It comes along as it is, so Lumen still says that it can't be read.
  }
  return text;
}

export type CopyOptions = {
  /** Lumen's data folder. Nothing in it is ever written or opened. */
  from: string;
  /** Where the copy is made. Nothing may lie there yet. */
  to: string;
  /** The place the copy gets afterwards, beside `to`. Its paths lead there. */
  place: string;
  /** Free bytes on the disk. Only tests say another number. */
  free?: number;
  /** Only tests use it, to disturb a copy half way. */
  reached?(step: 'files' | 'databases' | 'checked'): void;
};

/**
 * Makes a checked copy of the data of a closed Lumen. If anything goes wrong,
 * nothing is left at `to`, and Lumen's folder is as it was in any case.
 */
export function copyLumen(options: CopyOptions): Copied {
  const { to, place, free, reached } = options;
  if (!isFile(join(options.from, 'lumen.db'))) throw new CopyError('missing');
  const from = realpathSync.native(options.from);
  const near = realpathSync.native(dirname(to));
  if (within(from, near) || within(near, from)) throw new CopyError('unusual');
  if (dirname(place) !== dirname(to)) throw new CopyError('unusual');
  if (isInUse(from)) throw new CopyError('open');
  try {
    // A folder that is already there belongs to somebody, so it is not removed.
    mkdirSync(to, { mode: 0o700 });
  } catch (error) {
    throw failureOf(error);
  }
  try {
    const before = traces(from);
    const list = listing(from);
    const size = (path: string) => at(path)?.size ?? 0;
    const databases = list.parts
      .flatMap((part) =>
        BESIDE.map((end) => join(from, part, `lumen.db${end}`))
      )
      .reduce((sum, path) => sum + size(path), 0);
    const files = list.files.reduce((sum, item) => sum + item.size, 0);
    const missing = missingSpace({ from, to: near, files, databases }, free);
    if (missing > 0) throw new CopyError('full');

    // Without its folder Lumen can neither open nor delete a project.
    for (const part of [...list.parts, ...list.unopened])
      mkdirSync(join(to, part), { recursive: true, mode: 0o700 });
    for (const { path, mode } of list.folders)
      mkdirSync(join(to, path), { recursive: true, mode: mode | 0o700 });
    const hashes = new Map<string, string>();
    for (const { path, mode, link } of list.files) {
      if (link !== undefined) {
        symlinkSync(link, join(to, path));
        continue;
      }
      hashes.set(path, take(join(from, path), join(to, path)));
      chmodSync(join(to, path), mode | 0o600);
    }
    for (const path of list.voiceLists) {
      mkdirSync(join(to, dirname(path)), { recursive: true, mode: 0o700 });
      const text = emptyVoiceList(readFileSync(join(from, path), 'utf8'));
      writeFileSync(join(to, path), text, { flag: 'wx', mode: 0o600 });
    }
    // Lumen names its folder as it was told, and a project's by its real path.
    const real = join(near, basename(place));
    const folders = [...list.parts, ...list.unopened].map(
      (part) => [join(from, part), join(real, part)] as const
    );
    const settings = () =>
      pageSettings(readFileSync(join(from, SETTINGS), 'utf8'), [
        ...folders,
        [from, resolve(place)],
        [resolve(options.from), resolve(place)],
      ]);
    if (hashes.has(SETTINGS)) writeFileSync(join(to, SETTINGS), settings());
    reached?.('files');

    const mark = { id: randomUUID(), at: Date.now() };
    const counts: Counts = { records: 0, chats: 0 };
    let [originals, projects] = [0, 0];
    let listed: string[] = [];
    let begun: string[] = [];
    let bin: string[] = [];
    const scratch = join(to, '.compare');
    for (const part of list.parts) {
      const copy = join(to, part, 'lumen.db');
      takeDatabase(join(from, part, 'lumen.db'), copy);
      const settled = settleDatabase(copy, { from, place, since: mark.at });
      originals += settled.originals.filter(
        (hash) => hashes.get(join(part, 'raw', hash)) !== hash
      ).length;
      // The first one is the data folder itself, and names all the others.
      if (!part) ({ projects: listed, begun, bin } = settled);
      // Lumen's bin comes along too, but is no project that people see.
      if (!part || listed.includes(basename(part))) {
        projects += 1;
        counts.records += settled.records;
        counts.chats += settled.chats;
      }
      // Once more from the original: a fault in the steps above shows here.
      mkdirSync(scratch, { mode: 0o700 });
      takeDatabase(join(from, part, 'lumen.db'), join(scratch, 'lumen.db'));
      const changes: PathChange[] = settled.paths;
      const original = join(scratch, 'lumen.db');
      if (!compareDatabases(original, copy, changes, mark.at))
        throw new CopyError('failed');
      rmSync(scratch, { recursive: true });
    }
    if (
      hashes.has(SETTINGS) &&
      readFileSync(join(to, SETTINGS), 'utf8') !== settings()
    )
      throw new CopyError('failed');
    reached?.('databases');

    const lost = listed.filter((id) => {
      const part = join('projects', id);
      const isUnopened = list.unopened.includes(part) && !begun.includes(id);
      return !list.parts.includes(part) && !isUnopened;
    }).length;
    const made = [...list.parts, ...list.unopened];
    writeFileSync(join(to, COPY_MARK), JSON.stringify(mark), {
      flag: 'wx',
      mode: 0o600,
    });
    flushAll(to);
    flush(dirname(to));
    reached?.('checked');
    if (isInUse(from)) throw new CopyError('open');
    if (traces(from) !== before) throw new CopyError('changed');
    return {
      ...mark,
      ...counts,
      projects,
      bin: bin.filter((id) => made.includes(join('projects', id))).length,
      files: hashes.size,
      recordings: list.recordings,
      lost,
      originals,
      unknown: list.unknown,
    };
  } catch (error) {
    rmSync(to, { recursive: true, force: true, maxRetries: 5 });
    throw failureOf(error);
  }
}

export function failureOf(error: unknown): CopyError {
  if (error instanceof CopyError) return error;
  const { code } = (error ?? {}) as { code?: unknown };
  const name = typeof code === 'string' ? code : '';
  if (name === 'too-old' || name === 'too-new') return new CopyError(name);
  if (/^(?:ENOSPC|EDQUOT|SQLITE_FULL)$/.test(name))
    return new CopyError('full');
  if (/^SQLITE_(?:CORRUPT|NOTADB)/.test(name)) return new CopyError('damaged');
  if (name === 'ENOENT') return new CopyError('changed');
  return new CopyError('failed');
}

/** The mark of a copy, or null if the folder has none. */
export function markIn(folder: string): string | null {
  try {
    const { id } = JSON.parse(
      readFileSync(join(folder, COPY_MARK), 'utf8')
    ) as { id?: unknown };
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}
