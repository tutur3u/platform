/**
 * Key changes of this process whose keychain call (a removal's delete or a save's
 * write) is running, per key file lock. Such a change holds that lock, so a key
 * change of this process that waits for the lock in vain is told a key change is
 * running, not that the lock is busy, which is about leftover locks and other processes.
 */
const running = new Map<string, number>();

export const changeRunning = (lock: string) => running.has(lock);

/**
 * Runs a keychain call that is made under the key file lock, a removal's delete
 * or a save's write (the only two), and notes it as running meanwhile.
 */
export async function noteChange<T>(lock: string, run: () => Promise<T>) {
  running.set(lock, (running.get(lock) ?? 0) + 1);
  try {
    return await run();
  } finally {
    const left = (running.get(lock) ?? 1) - 1;
    if (left > 0) running.set(lock, left);
    else running.delete(lock);
  }
}
