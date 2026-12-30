import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { basename, extname, sep } from 'node:path';
import { isWhatItSays } from './file-kind.ts';

/**
 * What can be added. Its first bytes have to say the same. Sound and film
 * aren't here, because it would hand them to other programs of this computer.
 */
export const KINDS: readonly string[] = [
  ...['pdf', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'epub'],
  ...['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'html', 'htm', 'xml'],
  ...['yaml', 'yml', 'log', 'eml', 'srt', 'vtt'],
  ...['png', 'jpg', 'jpeg', 'webp', 'gif'],
];
/** As much as the engine takes of one file. */
export const FILE_BYTES = 20 * 1_024 * 1_024;

export type NotTaken =
  | 'kind'
  | 'mixed'
  | 'own'
  | 'empty'
  | 'too_large'
  | 'failed';

const endingOf = (path: string) => extname(path).slice(1).toLowerCase();

/** The name without its folder, and without signs that hide its ending. */
export const plainName = (path: string): string =>
  basename(path)
    .toWellFormed()
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '')
    .trim()
    .slice(0, 1_000) || 'file';

/** Reads one file that the person chose, or says why not. */
export async function readChosenFile(
  chosen: string,
  /** The folder of this app. Nothing of it is taken, such as saved keys. */
  own: string
): Promise<Uint8Array | NotTaken> {
  try {
    // What a link points at counts, and not what the link is called.
    const path = await realpath(chosen);
    const inside = (await realpath(own)) + sep;
    // The disk of a Mac takes both cases for the same name.
    if (path.toLowerCase().startsWith(inside.toLowerCase())) return 'own';
    const ending = endingOf(path);
    if (!KINDS.includes(ending)) return 'kind';
    // The engine gets the name that was chosen, so both have to say the same.
    if (endingOf(chosen) !== ending) return 'mixed';
    // Without waiting: a pipe opens only once something writes to it.
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
    try {
      const now = await file.stat();
      if (!now.isFile()) return 'kind';
      if (now.size > FILE_BYTES) return 'too_large';
      // One more, to see that it hasn't grown meanwhile.
      const bytes = Buffer.alloc(now.size + 1);
      let size = 0;
      while (size < bytes.length) {
        const rest = bytes.length - size;
        const { bytesRead } = await file.read(bytes, size, rest, size);
        if (bytesRead === 0) break;
        size += bytesRead;
      }
      // It was changed meanwhile, so this may be half of it.
      if (size !== now.size) return 'failed';
      if (size === 0) return 'empty';
      const whole = bytes.subarray(0, size);
      return isWhatItSays(ending, whole) ? whole : 'mixed';
    } finally {
      await file.close();
    }
  } catch {
    // The error would name a folder of this computer.
    return 'failed';
  }
}
