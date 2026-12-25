import { app } from 'electron';

/**
 * Closing the pages of a window holds a quit back. It goes on once the window
 * has closed, unless the person stays.
 */
export function followQuit(stayed: () => void) {
  let isQuitting = false;
  const onQuit = () => {
    isQuitting = true;
  };
  app.on('before-quit', onQuit);
  return {
    stays() {
      isQuitting = false;
      stayed();
    },
    closed() {
      app.removeListener('before-quit', onQuit);
      if (isQuitting) app.quit();
    },
  };
}
