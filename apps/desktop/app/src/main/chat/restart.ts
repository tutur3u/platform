import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { flush, isThere, writeWhole } from '../this-mac/disk.ts';

// Main only. No production provider until Mac protection, deletion and
// rollback have been reviewed together. Never take a key or a path from IPC.
export type DraftProtection = {
  seal(text: string): Buffer;
  open(ciphertext: Buffer): string;
};

const LIMIT = 16 * 1024 * 1024;
const purpose = 'Tuturuuu native Chat unsent v1\n';

/** A single private file outside the engine. Never scan backups or partials. */
export function restartFile(folder: string, protection: DraftProtection) {
  const file = join(folder, 'native-chat-unsent-v1');
  // The checks and the read share one descriptor. A link is refused, and a pipe
  // cannot block the app.
  const sealedIn = (path: string) => {
    const opened = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
    try {
      const info = fstatSync(opened);
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        info.size > LIMIT ||
        info.size === 0 ||
        (info.mode & 0o077) !== 0
      )
        throw new Error('Invalid draft file');
      return readFileSync(opened);
    } finally {
      closeSync(opened);
    }
  };
  const decode = (path: string) => {
    const text = protection.open(sealedIn(path));
    if (!text.startsWith(purpose)) throw new Error('Unknown draft format');
    return text.slice(purpose.length);
  };
  return {
    read(): string | undefined {
      return isThere(file) ? decode(file) : undefined;
    },
    aside() {
      if (!isThere(file)) return;
      renameSync(file, file + '.' + randomUUID() + '.aside');
      flush(dirname(file));
    },
    save(text: string | undefined) {
      if (text === undefined) {
        if (isThere(file)) {
          unlinkSync(file);
          flush(folder);
        }
        return;
      }
      const sealed = protection.seal(purpose + text);
      if (!sealed.length || sealed.length > LIMIT || sealed.includes(text))
        throw new Error('Invalid sealed draft');
      writeWhole(
        file,
        sealed,
        file + '.' + randomUUID() + '.partial',
        (path) => {
          if (decode(path) !== text) throw new Error('Draft check failed');
        }
      );
    },
  };
}

export type RestartFile = ReturnType<typeof restartFile>;
