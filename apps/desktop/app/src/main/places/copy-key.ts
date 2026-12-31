import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Session } from 'electron';

/** Leads nowhere, by its last word, so nothing is ever sent there. */
const HOST = 'copy.invalid';
const URL_OF_KEY = `https://${HOST}/`;
const NAME = 'last-reads';
/** The copy itself ends much sooner. */
const LASTS_S = 30 * 24 * 3600;
const MOST_BYTES = 64 * 1024 * 1024;

/** One value that goes with the sign-in of an account, and is kept like it. */
export type CopyKey = {
  get(): Promise<string | null>;
  /** Resolves once it is on the disk. */
  set(value: string): Promise<void>;
  remove(): Promise<void>;
  /** On the disk nobody can read it. False also if nobody can tell. */
  isHidden(value: string): Promise<boolean>;
};

type Store = Pick<Session, 'cookies' | 'getStoragePath'>;
/** In the cookies of this account, which are encrypted like its sign-in. */
export function copyKeyIn(web: Store): CopyKey {
  const { cookies } = web;
  return {
    async get() {
      const [found] = await cookies.get({ url: URL_OF_KEY, name: NAME });
      return found?.value || null;
    },
    async set(value) {
      await cookies.set({
        ...{ url: URL_OF_KEY, name: NAME, value, path: '/' },
        ...{ httpOnly: true, secure: true, sameSite: 'strict' },
        expirationDate: Math.floor(Date.now() / 1000) + LASTS_S,
      });
      await cookies.flushStore();
    },
    async remove() {
      await cookies.remove(URL_OF_KEY, NAME);
      await cookies.flushStore();
    },
    async isHidden(value) {
      const path = web.getStoragePath();
      if (!path) return false;
      let isFound = false;
      // Chromium has had the file in both places.
      for (const at of ['Cookies', join('Network', 'Cookies')])
        for (const end of ['', '-wal', '-journal']) {
          const bytes = await readFile(join(path, at + end)).catch(
            (error: NodeJS.ErrnoException) => {
              if (error.code === 'ENOENT' || error.code === 'ENOTDIR')
                return null;
              throw error;
            }
          );
          if (!bytes) continue;
          if (bytes.length > MOST_BYTES || bytes.includes(value)) return false;
          // The name of the host is never encrypted, so this is the right file.
          if (bytes.includes(HOST)) isFound = true;
        }
      return isFound;
    },
  };
}
