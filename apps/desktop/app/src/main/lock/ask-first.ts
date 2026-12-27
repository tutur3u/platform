import { type BaseWindow, dialog } from 'electron';
import { isLocked, onLockNews } from './state.ts';
import { lockText } from './text.ts';

let isSaid = false;

/**
 * Something may be unsaved, and only the person themself may give it up. True
 * if the app is locked; then it says so. The lock goes on behind that box.
 */
export function mustUnlockFirst(window: BaseWindow): boolean {
  if (!isLocked()) return false;
  if (isSaid) return true;
  isSaid = true;
  const box = new AbortController();
  const done = () => {
    stop();
    isSaid = false;
  };
  // Once it is open, there is nothing more to say.
  const stop = onLockNews(() => {
    if (isLocked()) return;
    done();
    box.abort();
  });
  const { first, firstText } = lockText();
  dialog
    .showMessageBox(window, {
      type: 'info',
      message: first,
      detail: firstText,
      signal: box.signal,
    })
    .then(done, done);
  return true;
}
