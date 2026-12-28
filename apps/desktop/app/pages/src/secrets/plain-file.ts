import { closeSync, constants, lstatSync, openSync } from 'node:fs';

const linked = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
const refused = () => Object.assign(new Error('The path is a link'), { code: 'ELOOP' });

/**
 * Opens a path for reading and refuses every link with ELOOP. The caller checks
 * and reads through the returned descriptor, so what was checked is what is read.
 */
export function openPlain(path: string) {
  let file: number;
  try {
    file = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    // Windows reports a dangling or folder link as a missing file or a folder.
    if (linked(path)) throw refused();
    throw error;
  }
  if (constants.O_NOFOLLOW) return file;
  try {
    // Windows has no such flag, so the link is looked for while the file is held open.
    if (linked(path)) throw refused();
    return file;
  } catch (error) {
    closeSync(file);
    throw error;
  }
}

export const errorCode = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code;
