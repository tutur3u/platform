import { chmodSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { LumenError } from './errors';

export function lumenHome(env: Record<string, string | undefined> = process.env) {
  return resolve(env.LUMEN_HOME || join(homedir(), '.lumen'));
}

/** Creates a directory only its owner can enter. */
export function ensurePrivateDir(dir: string) {
  // The directory mode is tightened below, so it must be Lumen's own.
  if (resolve(dir) === resolve(homedir())) {
    throw new LumenError('invalid_data_dir', 400, 'LUMEN_HOME cannot be your home directory');
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') chmodSync(dir, 0o700);
  return dir;
}

/** What a system leaves in any folder that somebody looked into or copied. It says nothing about whether Lumen was used. */
export const systemFile = (name: string) => /^(?:\.DS_Store|\._.*|\.localized|Icon\r|desktop\.ini|Thumbs\.db)$/i.test(name);

export const databasePath = (home: string) => join(home, 'lumen.db');
export const tokenPath = (home: string) => join(home, 'session-token');
export const logsPath = (home: string) => join(home, 'logs.db');
