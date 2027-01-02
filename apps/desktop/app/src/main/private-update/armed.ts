import type { ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

/** A helper verifies whole apps first, and that reads every file of them. */
export const READY_LIMIT_MS = 120_000;

/** A helper that is ready, and does nothing before the app has really quit. */
export type Armed = {
  ready(): boolean;
  cancel(): void;
  /** Electron's quit event is synchronous. A lost pipe fails closed. */
  commit(): void;
};

/**
 * Waits for the one word of a helper. It rejects if the helper ends, says
 * something else or takes too long, and then the helper hears that it is over.
 */
export async function armed(
  child: ChildProcessByStdio<Writable, Readable, null>,
  limitMs: number,
  begin = () => {}
): Promise<Armed> {
  let alive = true;
  child.stdin.on('error', () => {
    alive = false;
  });
  await new Promise<void>((resolve, reject) => {
    const fail = () => {
      alive = false;
      clearTimeout(timer);
      child.stdin.destroy();
      reject(new Error('Helper unavailable'));
    };
    const timer = setTimeout(fail, limitMs);
    child.on('error', fail);
    child.on('exit', fail);
    child.stdout.on('error', fail);
    try {
      begin();
    } catch {
      fail();
      return;
    }
    child.stdout.once('data', (line: Buffer) => {
      if (line.toString() !== 'ready\n') return fail();
      clearTimeout(timer);
      resolve();
    });
  });
  child.unref();
  return {
    ready: () => alive && child.stdin.writable,
    cancel: () => child.stdin.destroy(),
    commit() {
      if (alive) child.stdin.end('Y');
    },
  };
}
