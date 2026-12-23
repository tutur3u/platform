import { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { privateFolder, Refused } from './private-files';

/**
 * Holds a name for as long as this process lives. The system itself lets go when the process ends, however
 * it ends, so nothing is ever left locked after a crash.
 */
export function hold(folder: string, name: string, taken: string): () => void {
  const db = new Database(join(privateFolder(folder), `${name}.lock`), { create: true, readwrite: true });
  try {
    db.run('PRAGMA busy_timeout = 0');
    db.run('PRAGMA locking_mode = EXCLUSIVE');
    db.run('BEGIN EXCLUSIVE');
  } catch {
    db.close();
    throw new Refused('busy', taken);
  }
  return () => db.close();
}
