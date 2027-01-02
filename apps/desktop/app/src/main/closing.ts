import type { BaseWindow } from 'electron';

/**
 * What the window does, as long as it is there. Saving, a page that has drawn or
 * an answer may end only after it has closed, and then there is nothing to do.
 */
export const livesWith =
  (window: Pick<BaseWindow, 'isDestroyed'>) =>
  <A extends unknown[]>(run: (...args: A) => void) =>
  (...args: A): void => {
    if (!window.isDestroyed()) run(...args);
  };

/** The file and line of our own code, and nothing that the error says. */
const placeOf = (error: unknown) =>
  (error instanceof Error &&
    /([\w.-]+\.[jt]s:\d+)/.exec(error.stack ?? '')?.[1]) ||
  'unknown';

let isEnding = false;
/**
 * From here on the app only ends, and all is saved by now. A message about a
 * fault would stop that, and an update would wait until somebody answers it.
 */
export const endsQuietly = () => {
  isEnding = true;
};
/** There is a window again, so the app did not end. */
export const goesOn = () => {
  isEnding = false;
};

/**
 * A fault that nothing else caught. The log names its place and none of its
 * words, and the person hears that the app should be opened anew. Nobody can say
 * what still works after it, so this never stays without a word.
 */
export function hearFaults(
  on: Pick<NodeJS.Process, 'on'>,
  tell: () => Promise<void>,
  say: (line: string) => void = (line) => console.error(line)
): void {
  let isTelling = false;
  on.on('uncaughtException', (error) => {
    say(`[app] A fault${isEnding ? ' while closing' : ''}: ${placeOf(error)}`);
    if (isEnding || isTelling) return;
    isTelling = true;
    void tell()
      .catch(() => say('[app] Nobody could be told of the fault'))
      .finally(() => {
        isTelling = false;
      });
  });
}
