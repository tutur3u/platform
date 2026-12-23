import { execFileSync } from 'node:child_process';
import { constants, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

/** This repository. */
export const REPOSITORY = realpathSync(resolve(import.meta.dir, '../..'));

/** What must stay private is never read from inside a repository, this one, another copy or any other: one `git add` would publish it. */
function inRepository(path: string) {
  const real = realpathSync(path);
  if (real.startsWith(REPOSITORY + sep)) return true;
  // Another working copy has a file of this name instead of a folder.
  for (let folder = dirname(real); ; folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) return true;
    if (folder === dirname(folder)) return false;
  }
}

export class Refused extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'Refused';
  }
}

/**
 * The home folder in the system's own record of this account. A changed HOME must not lead to a second,
 * empty ledger, and what Bun says about the account follows HOME, so the system is asked directly.
 */
export function accountHome(): string {
  let record = '';
  try {
    const [command, args] = process.platform === 'darwin' ? ['/usr/bin/id', ['-P']] as const : ['/usr/bin/getent', ['passwd', String(process.getuid?.())]] as const;
    record = execFileSync(command, args, { encoding: 'utf8', env: {}, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch { /* Refused below. */ }
  // Both end in ":home:shell".
  const home = record.trim().split(':').at(-2);
  if (!home || !isAbsolute(home)) throw new Refused('folder', 'The home folder of this account could not be found.');
  return home;
}

export const benchmarkFolder = () => join(accountHome(), '.lumen-benchmark');

/** Makes the folder, or accepts it only when nobody else on this computer can use it. */
export function privateFolder(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const found = lstatSync(path);
  if (!found.isDirectory() || found.uid !== process.getuid?.() || found.mode & 0o077) {
    throw new Refused('folder', `${path} must be a folder only you can open (chmod 700).`);
  }
  return path;
}

/** The text of a file, never through a link. Looked at and read through the same open file. */
export function ownFile(path: string, most = Infinity): { text: string; links: number } | undefined {
  let file: number;
  try { file = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); } catch { return undefined; }
  try {
    const found = fstatSync(file);
    return found.isFile() && found.size <= most ? { text: readFileSync(file, 'utf8'), links: found.nlink } : undefined;
  } finally { closeSync(file); }
}

/** Reads a file by path without following a link, and only when nobody else can read it. */
export function readPrivateFile(path: string, most: number, what: string): string {
  let file: number;
  try {
    file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    throw new Refused('file', `The ${what} could not be opened. It must be a file of its own, not a link.`);
  }
  try {
    const found = fstatSync(file);
    if (!found.isFile()) throw new Refused('file', `The ${what} is not a file.`);
    if (inRepository(path)) throw new Refused('file', `The ${what} is inside a repository. Keep it somewhere else.`);
    if (found.uid !== process.getuid?.() || found.mode & 0o077) throw new Refused('file', `The ${what} can be read by others. Run chmod 600 on it.`);
    if (!found.size || found.size > most) throw new Refused('file', `The ${what} is empty or too large.`);
    return readFileSync(file, 'utf8');
  } finally {
    closeSync(file);
  }
}
