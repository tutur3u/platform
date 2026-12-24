import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { keychainOff } from './store-errors';

/** Which folder is at `dir` now: its device and inode. Throws if there is none. */
export const incarnationOf = (dir: string) => {
  const info = statSync(dir, { bigint: true });
  return `${info.dev}:${info.ino}`;
};

/** Whether the folder at `dir` is still that one. False as well when there is none. */
export const stillThere = (dir: string, incarnation: string) => {
  try { return incarnationOf(dir) === incarnation; } catch { return false; }
};

/** The part of `Bun.secrets` that Lumen uses. */
export interface Keychain {
  get(query: { service: string; name: string }): Promise<string | null>;
  set(entry: { service: string; name: string; value: string }): Promise<void>;
  delete(query: { service: string; name: string }): Promise<boolean>;
}

/**
 * Names a data folder in the keychain: the first 16 hex digits of the SHA-256 of
 * its canonical path (the system's real path, which resolves links and letter
 * case). Every keychain entry of a data folder is stored under
 * `<homeId>:<key name>`, so its entries belong to the same folder as its key file
 * lock and its record of removals. The folder must exist.
 */
export function homeId(home: string) {
  return idOfCanonical(realpathSync.native(home));
}

export const idOfCanonical = (canonical: string) => createHash('sha256').update(canonical).digest('hex').slice(0, 16);

/** Where the system keychain comes from. The only place that touches `Bun.secrets`. */
export const keychains = {
  system: (): Keychain => (Bun as unknown as { secrets: Keychain }).secrets,
};

/** Stands in for the keychain when it is turned off: every call fails, none reaches the system. */
export const offKeychain: Keychain = {
  get: async () => Promise.reject(keychainOff()),
  set: async () => Promise.reject(keychainOff()),
  delete: async () => Promise.reject(keychainOff()),
};
