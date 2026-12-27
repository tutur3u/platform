import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { TIMES } from '../../shared/lock.ts';

export type LockSettings = {
  on: boolean;
  after: number;
  /** The app has offered the lock, which it does once. */
  offered: boolean;
  /** The file could not be read, so nobody knows what was chosen. */
  damaged?: true;
};

const NONE: LockSettings = { on: false, after: 5, offered: false };
/** Locked is the safe guess. Whoever has the Mac's password can open it. */
const DAMAGED: LockSettings = {
  on: true,
  after: 5,
  offered: true,
  damaged: true,
};

export function readLockSettings(path: string): LockSettings {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    const { code } = error as { code?: string };
    return code === 'ENOENT' || code === 'ENOTDIR' ? NONE : DAMAGED;
  }
  try {
    const { on, after, offered } = JSON.parse(text) as LockSettings;
    if (
      typeof on === 'boolean' &&
      typeof offered === 'boolean' &&
      (TIMES as readonly number[]).includes(after)
    )
      return { on, after, offered };
  } catch {
    // Not JSON, or not an object.
  }
  return DAMAGED;
}

/** Throws if it can't be written; the file is then as it was. */
export function writeLockSettings(
  path: string,
  { on, after, offered }: LockSettings
): void {
  const next = `${path}.new`;
  writeFileSync(next, JSON.stringify({ on, after, offered }), { mode: 0o600 });
  renameSync(next, path);
}
