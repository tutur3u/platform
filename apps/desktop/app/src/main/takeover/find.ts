import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { writeWhole } from '../this-mac/disk.ts';
import { isFile, isFolder } from './files.ts';

const LUMEN = 'Library/Application Support/Lumen';

/**
 * The data of the separate Lumen app, only where that app keeps it. Nothing in
 * there is opened. Null: there is none.
 */
export function findLumen(home: string): string | null {
  const folder = join(home, LUMEN, 'data');
  const isWhole = isFolder(folder) && isFile(join(folder, 'lumen.db'));
  return isWhole ? folder : null;
}

/** The person has clicked in Lumen to bring its data here. */
export type Handover = {
  id: string;
  /** The click was too long ago to act on it without the person. */
  isLate: boolean;
};

const LARGEST_NOTE = 4_096;
const VALID_FOR_MS = 15 * 60_000;
/** Beside Lumen's data, never in it. */
const notes = (home: string) => join(home, LUMEN, 'upgrade', 'handover');

/** Never through a link, and never waiting for another program. */
const HOW = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** Opened once, so what is checked is also what is read. */
function noteAt(path: string): Record<string, unknown> | null {
  let file: number | undefined;
  try {
    file = openSync(path, HOW);
    const info = fstatSync(file);
    if (!info.isFile() || info.uid !== process.getuid?.()) return null;
    // One byte more than allowed shows a note that is too long.
    const bytes = Buffer.alloc(LARGEST_NOTE + 1);
    let size = 0;
    for (let n = -1; n !== 0; size += n)
      n = readSync(file, bytes, size, bytes.length - size, null);
    if (size > LARGEST_NOTE) return null;
    const note: unknown = JSON.parse(bytes.toString('utf8', 0, size));
    return note && typeof note === 'object' ? { ...note } : null;
  } catch {
    return null;
  } finally {
    if (file !== undefined) closeSync(file);
  }
}

function isSame(a: string, b: string): boolean {
  try {
    const [one, other] = [statSync(a), statSync(b)];
    return one.dev === other.dev && one.ino === other.ino;
  } catch {
    return false;
  }
}

/**
 * Any program of this person could write the note. So it only says that somebody
 * asked: it can't name another folder, and nothing else in it is used.
 */
export function findHandover(home: string, now: number): Handover | null {
  const [data, folder] = [findLumen(home), notes(home)];
  if (!data || !isFolder(join(folder, '..')) || !isFolder(folder)) return null;
  const note = noteAt(join(folder, 'from-lumen.json'));
  if (note?.form !== 1) return null;
  const { id, made } = note;
  if (typeof id !== 'string' || !/^[\w-]{8,64}$/.test(id)) return null;
  const age = now - Date.parse(String(made));
  if (!(age >= -VALID_FOR_MS)) return null;
  if (typeof note.data !== 'string' || !isSame(note.data, data)) return null;
  if (noteAt(join(folder, 'result.json'))?.id === id) return null;
  return { id, isLate: age > VALID_FOR_MS };
}

/** Of a copy that is here: how much it holds, and when it was made. */
export type Made = { records: number; at: number };

/**
 * Lumen reads this when it opens next. Null: nothing was copied. Without an
 * answer, Lumen offers the way again.
 */
export function answerLumen(
  home: string,
  id: string,
  made: Made | null,
  now: number
): void {
  const folder = notes(home);
  try {
    if (!isFolder(join(folder, '..')) || !isFolder(folder)) return;
    const at = new Date(made?.at ?? now).toISOString();
    const state = made ? 'copied' : 'failed';
    const result = { form: 1, id, state, records: made?.records ?? 0, at };
    writeWhole(join(folder, 'result.json'), JSON.stringify(result));
  } catch {
    console.warn('[takeover] The answer for Lumen could not be written');
  }
}
