import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, fstatSync, lstatSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../errors';
import { type LockOptions, withFileLock } from './file-lock';
import { errorCode, openPlain } from './plain-file';
import { writePrivateFile } from '../server/token';

function insecure(why: string): never {
  throw new LumenError('insecure_key_file', 500, why);
}

/**
 * The opt-in alternative to the system keychain: a JSON file that only its owner
 * may read, in a directory only its owner may enter. Anything looser is refused
 * rather than repaired, because the keys may already have been read.
 */
export interface FileStoreOptions extends LockOptions {
  /** Test seam: runs once the modify step has its snapshot and before it writes. */
  afterSnapshot?: () => void;
}

export class FileSecretStore {
  readonly path: string;
  /** Held by every process that changes the key file, so none works from a stale copy. */
  readonly lockPath: string;

  constructor(
    private readonly home: string,
    private readonly options: FileStoreOptions = {}
  ) {
    this.path = join(home, 'secrets.json');
    this.lockPath = `${this.path}.lock`;
  }

  exists() {
    try {
      lstatSync(this.path);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }

  private checkDirectory() {
    if (statSync(this.home).mode & 0o077) {
      insecure(`${this.home} is open to other users. Run: chmod 700 "${this.home}"`);
    }
  }

  read(): Record<string, string> {
    this.checkDirectory();
    let file: number;
    try {
      file = openPlain(this.path);
    } catch (error) {
      if (errorCode(error) === 'ELOOP') insecure(`${this.path} is a link`);
      throw error;
    }
    try {
      const info = fstatSync(file);
      if (!info.isFile()) insecure(`${this.path} is not a file`);
      if (info.mode & 0o077) {
        insecure(`${this.path} is open to other users. Run: chmod 600 "${this.path}"`);
      }
      if (process.getuid && info.uid !== process.getuid()) {
        insecure(`${this.path} belongs to another user`);
      }
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      // Lumen writes an object only. Anything else may be what is left of one, so it does not count as a file without keys.
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) insecure(`${this.path} is damaged`);
      return Object.fromEntries(
        Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      );
    } catch (error) {
      // A parse error message can quote the file, which holds keys.
      if (error instanceof SyntaxError) insecure(`${this.path} is damaged`);
      throw error;
    } finally {
      closeSync(file);
    }
  }

  /**
   * Reads the file, lets `modify` produce the next contents from it, and writes
   * them, all under the lock shared with every other process, so the file the
   * change is made to is the file as it is when the change is written. `modify`
   * gets null when there is no file, and returns null to leave the file as it
   * is. Returns whether the file was written. Fails with `key_file_busy` rather
   * than ever writing without the lock.
   */
  update(modify: (current: Record<string, string> | null) => Record<string, string> | null) {
    this.checkDirectory();
    return withFileLock(this.lockPath, () => this.updateHeld(modify), this.options);
  }

  /** `update` for a caller that already holds the lock. */
  updateHeld(modify: (current: Record<string, string> | null) => Record<string, string> | null) {
    this.checkDirectory();
    const current = this.exists() ? this.read() : null;
    const next = modify(current);
    this.options.afterSnapshot?.();
    if (next === null) return false;
    writePrivateFile(this.path, `${JSON.stringify(next)}\n`);
    return true;
  }

  /**
   * Begins an empty file and keeps the one that cannot be read next to it, as it may still hold keys. Only for a
   * press of the person. The caller holds the lock.
   */
  setAsideHeld() {
    this.checkDirectory();
    // What a link leads to is not ours to change, and neither is a file of another user.
    if (lstatSync(this.path).isFile()) try { chmodSync(this.path, 0o600); } catch {}
    renameSync(this.path, `${this.path}.unreadable-${randomBytes(4).toString('hex')}`);
    writePrivateFile(this.path, '{}\n');
  }

  /**
   * Deletes the file. The caller holds the lock, so a save in progress cannot
   * bring it back.
   */
  removeHeld() {
    if (!this.exists()) return;
    this.checkDirectory();
    rmSync(this.path, { force: true });
  }
}
