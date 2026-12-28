import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import type { Keychain } from '../this-mac/keys.ts';
import { mark } from './approval.ts';

export type Encryption = Keychain & { isEncryptionAvailable(): boolean };
const hash = (b: Buffer) => createHash('sha256').update(b).digest();
const prefix = (person: string) => Buffer.from('val-1 ' + mark(person) + '\n');
const missing = (error: unknown) =>
  (error as NodeJS.ErrnoException)?.code === 'ENOENT';
export type SlotState = 'absent' | 'present' | 'damaged' | 'unavailable';

/** One private file outside Lumen, This Mac, exports and project data. */
export function valSlot(path: string, crypto: Encryption) {
  let revision = 0;
  const exists = () => {
    try {
      lstatSync(path);
      return true;
    } catch (error) {
      return !missing(error);
    }
  };
  const remove = () => {
    revision++;
    try {
      unlinkSync(path);
    } catch (error) {
      if (!missing(error)) return false;
    }
    return !exists();
  };
  // The checks and the read share one descriptor, so the file that passes is
  // the file that is read. A link is refused, and a pipe cannot block the app.
  const read = () => {
    const file = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
    try {
      const stat = fstatSync(file);
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        stat.uid !== process.getuid?.() ||
        (stat.mode & 0o777) !== 0o600 ||
        stat.size > 32768
      )
        throw new Error('Invalid Val file');
      return readFileSync(file);
    } finally {
      closeSync(file);
    }
  };
  const available = () => {
    try {
      return crypto.isEncryptionAvailable() === true;
    } catch {
      return false;
    }
  };
  const state = (person: string): SlotState => {
    if (!exists()) return available() ? 'absent' : 'unavailable';
    try {
      const file = read(),
        head = prefix(person);
      if (
        file.length <= head.length + 32 ||
        !file.subarray(0, head.length).equals(head) ||
        !hash(file.subarray(head.length + 32)).equals(
          file.subarray(head.length, head.length + 32)
        )
      )
        return 'damaged';
      return available() ? 'present' : 'unavailable';
    } catch {
      return 'damaged';
    }
  };
  const open = async (person: string) => {
    const turn = revision;
    if (state(person) !== 'present') return null;
    try {
      const file = read(),
        head = prefix(person);
      const { result } = await crypto.decryptStringAsync(
        file.subarray(head.length + 32)
      );
      if (
        turn !== revision ||
        !result.startsWith(head.toString()) ||
        !read().equals(file)
      )
        return null;
      const key = Buffer.from(result.slice(head.length));
      if (
        key.length > 0 &&
        key.length <= 4096 &&
        /^[A-Za-z0-9._~+/-]+=*$/.test(key.toString())
      )
        return key;
      key.fill(0);
    } catch {}
    return null;
  };
  return {
    state,
    open,
    exists,
    remove,
    generation: () => revision,
    settle(person: string | null) {
      if (!exists()) return true;
      // Missing cookies also occur offline and during renewal.
      if (!person) return true;
      try {
        const stored = read().subarray(0, prefix(person).length).toString();
        if (
          /^val-1 [a-f0-9]{64}\n$/.test(stored) &&
          stored !== prefix(person).toString()
        )
          return remove();
      } catch {}
      return true;
    },
    async save(person: string, key: Buffer, current: () => boolean) {
      const turn = revision;
      try {
        if (
          !current() ||
          state(person) !== 'absent' ||
          !key.length ||
          key.length > 4096 ||
          !/^[A-Za-z0-9._~+/-]+=*$/.test(key.toString())
        )
          return false;
        const head = prefix(person);
        const clear = head.toString() + key.toString();
        const sealed = await crypto.encryptStringAsync(clear);
        if (
          !sealed.length ||
          sealed.includes(key) ||
          (await crypto.decryptStringAsync(sealed)).result !== clear
        )
          return false;
        if (turn !== revision || !current() || state(person) !== 'absent')
          return false;
        const file = Buffer.concat([head, hash(sealed), sealed]);
        writeFileSync(path, file, { flag: 'wx', mode: 0o600, flush: true });
        revision++;
        return read().equals(file);
      } catch {
        return false;
      } finally {
        key.fill(0);
      }
    },
  };
}
