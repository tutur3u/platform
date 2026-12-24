import { app, type BaseWindow } from 'electron';

/**
 * What a person chose in a file window of the system. It counts only while the
 * app and its window stay: `otherwise` once either has begun to leave, also if
 * it then stays after all. The next question counts again.
 */
export async function whileHere<T>(
  window: BaseWindow,
  ask: () => Promise<T>,
  otherwise: T
): Promise<T> {
  let isLeaving = false;
  const leave = () => {
    isLeaving = true;
  };
  app.on('before-quit', leave);
  // An update closes the window before it says that the app quits.
  window.on('close', leave);
  try {
    const answer = await ask();
    // The news of a window that closes may come just behind the answer.
    await new Promise((resolve) => setImmediate(resolve));
    return isLeaving || window.isDestroyed() ? otherwise : answer;
  } finally {
    app.removeListener('before-quit', leave);
    window.removeListener('close', leave);
  }
}
