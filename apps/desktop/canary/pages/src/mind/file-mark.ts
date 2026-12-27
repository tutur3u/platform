import { createHash } from 'node:crypto';
import { type Stats, statfsSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { LumenError } from '../errors';

type Seen = Pick<Stats, 'ino' | 'birthtimeMs' | 'size' | 'mtimeMs'>;

/** Another file has the name of the one the person let in. Nothing of it was read. */
export class OtherFile extends LumenError {
  constructor() { super('mind_taken_back', 409); }
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32);

/**
 * Whether files keep their number there. Only the kind of disk the system itself is on is known to. Others, as on many USB
 * sticks and in networks, may count anew each time or have no numbers at all.
 */
export const disk = {
  steady: (path: string) => Promise.all([statfs(path), statfs('/')]).then(([there, here]) => there.type !== 0 && there.type === here.type, () => false),
  steadyNow(path: string) {
    try { const [there, here] = [statfsSync(path), statfsSync('/')]; return there.type !== 0 && there.type === here.type; } catch { return false; }
  },
};

/** Whether the number of this file says for certain which one it is. */
export const numbered = ({ ino, birthtimeMs }: Seen, steady: boolean) => steady && Number.isSafeInteger(ino) && ino > 0 && birthtimeMs > 0;

/**
 * Which file it is, whatever its name: from its number on the disk and the time it was made, so it stays when the file is
 * edited in place. Where that says nothing, from its size and time, so any change makes it another one. Nothing of its text is in it.
 */
export const markOf = (file: Seen, steady: boolean) => hash(numbered(file, steady) ? `file ${file.ino} ${file.birthtimeMs}` : `time ${file.size} ${file.mtimeMs}`);

/** For what is in a zip: any change of the zip makes it another one. */
export const zipMark = (zip: Seen, steady: boolean) => hash(`zip ${markOf(zip, steady)} ${zip.size} ${zip.mtimeMs}`);
