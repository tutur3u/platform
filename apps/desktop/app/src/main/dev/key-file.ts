import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
} from 'node:fs';
import { isThere, writeWhole } from '../this-mac/disk.ts';
import type { Keychain } from '../this-mac/keys.ts';

/** `this-mac/keys.ts` takes this for the answer of another Keychain. */
const foreign = () => new Error('Error while decrypting the ciphertext');

/** The key, from a plain file that belongs to this person and only to them. */
function readKeyFile(path: string): Buffer {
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
      stat.size !== 32
    )
      throw new Error('This is not the key file of Dev');
    return readFileSync(file);
  } finally {
    closeSync(file);
  }
}

/**
 * Stands in for the macOS Keychain, which would ask for the password again
 * after each new build of an app without a signature. Whoever can read the
 * files of this person can read the key too, so it is for made-up data only.
 */
export function fileKeychain(path: string): Keychain {
  return {
    async encryptStringAsync(text) {
      // A file that is there and not right is never replaced: it may be the
      // only key to what was saved.
      if (!isThere(path)) writeWhole(path, randomBytes(32));
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', readKeyFile(path), nonce);
      const sealed = Buffer.concat([
        cipher.update(text, 'utf8'),
        cipher.final(),
      ]);
      return Buffer.concat([nonce, cipher.getAuthTag(), sealed]);
    },
    async decryptStringAsync(sealed) {
      if (!isThere(path)) throw foreign();
      const key = readKeyFile(path);
      try {
        const open = createDecipheriv(
          'aes-256-gcm',
          key,
          sealed.subarray(0, 12),
          { authTagLength: 16 }
        );
        open.setAuthTag(sealed.subarray(12, 28));
        const text = Buffer.concat([
          open.update(sealed.subarray(28)),
          open.final(),
        ]);
        return { result: text.toString('utf8') };
      } catch {
        throw foreign();
      }
    },
  };
}
