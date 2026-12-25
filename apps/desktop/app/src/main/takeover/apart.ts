import { fileURLToPath } from 'node:url';
import { utilityProcess } from 'electron';
import type { Answer, CopyOrder } from './worker.ts';

/** Makes the copy in a process of its own. Aborting ends it at once. */
export function copyApart(
  order: CopyOrder,
  signal: AbortSignal
): Promise<Answer> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve({ failure: 'cancelled' });
    const child = utilityProcess.fork(
      fileURLToPath(new URL('./worker.js', import.meta.url)),
      [],
      { serviceName: 'Tuturuuu data copy', stdio: 'ignore' }
    );
    let answer: Answer = { failure: 'failed' };
    const stop = () => {
      answer = { failure: 'cancelled' };
      child.kill();
    };
    signal.addEventListener('abort', stop, { once: true });
    child.once('spawn', () => child.postMessage(order));
    child.once('message', (said: Answer) => {
      if (!signal.aborted) answer = said;
      child.kill();
    });
    // Only now does nobody write to the copy any more.
    child.once('exit', () => {
      signal.removeEventListener('abort', stop);
      resolve(answer);
    });
  });
}
