import { isQuiet } from './gate.ts';

/**
 * What connects where the gate can't reach: the updater of macOS, and the one
 * of a private build in a process of its own. Neither can be ended halfway, so
 * Offline mode waits for them, and nothing new begins meanwhile.
 */
const running = new Set<symbol>();
let waiting: (() => void) | null = null;

export const isUnderWay = (): boolean => running.size > 0;
export const mayBegin = (): boolean => !isQuiet() && waiting === null;

/** Gives back what says that it has ended, however it went. */
export function begins(): () => void {
  const one = Symbol();
  running.add(one);
  return () => {
    if (!running.delete(one) || running.size > 0) return;
    const run = waiting;
    waiting = null;
    run?.();
  };
}

/** Runs once nothing of it is under way. Null: nobody waits any longer. */
export function onceEnded(run: (() => void) | null): void {
  waiting = run;
  if (!run || running.size > 0) return;
  waiting = null;
  run();
}
export const isWaiting = (): boolean => waiting !== null;
