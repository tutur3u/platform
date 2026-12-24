import { Database } from 'bun:sqlite';
import { LumenError } from '../errors';

/**
 * Runs `work` in one process at a time. The system holds the lock and lets go when the process ends, however it ends, so
 * a crash leaves nothing behind that would have to be removed by hand. The file itself stays and is empty.
 */
export async function oneAtATime<T>(path: string, work: () => Promise<T>, waitMs = 5_000): Promise<T> {
  const guard = new Database(path, { create: true });
  try {
    for (const until = performance.now() + waitMs; ;) {
      try {
        guard.run('BEGIN EXCLUSIVE');
        break;
      } catch (error) {
        if ((error as { code?: string }).code !== 'SQLITE_BUSY') throw error;
        if (performance.now() >= until) throw new LumenError('voice_key_closed', 503);
        await Bun.sleep(20);
      }
    }
    return await work();
  } finally {
    guard.close();
  }
}
