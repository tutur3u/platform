import { type BaseWindow, dialog } from 'electron';
import { mustUnlockFirst } from './lock/ask-first.ts';
import { whileOpen, whileOpenNow } from './lock/state.ts';
import type { Strings } from './strings.ts';

/** A page that never answers must not keep the window open. */
export const CLOSE_LIMIT_MS = 3_000;

/** The reload clears the pressed button, so the email field works again. */
export function suggestEmail(
  window: BaseWindow,
  text: Strings,
  reload: () => unknown
): void {
  void whileOpen(async (signal) => {
    await dialog.showMessageBox(window, {
      type: 'info',
      message: text.browserSignInTitle,
      detail: text.browserSignInBody,
      signal,
    });
  }, undefined).then(reload, () => {});
}

const leaveBox = (text: Strings) => ({
  type: 'warning' as const,
  message: text.unsavedTitle,
  detail: text.unsavedBody,
  buttons: [text.stay, text.leave],
  defaultId: 0,
  cancelId: 0,
});

/** True if the person closes the window although something is not saved. */
export const askToClose = async (
  window: BaseWindow,
  text: Strings
): Promise<boolean> =>
  !mustUnlockFirst(window) &&
  whileOpen(async (signal) => {
    const box = { ...leaveBox(text), signal };
    return (await dialog.showMessageBox(window, box)).response === 1;
  }, false);

/**
 * The same for a web page that is about to leave. Electron wants the answer at
 * once, so this box holds up the app.
 */
export const askToLeave = (window: BaseWindow, text: Strings): boolean =>
  !mustUnlockFirst(window) &&
  whileOpenNow(
    () => dialog.showMessageBoxSync(window, leaveBox(text)) === 1,
    false
  );

/** Shows the whole address of a link. True if the person opens it. */
export const askToOpen = (
  window: BaseWindow,
  text: Strings,
  address: string
): Promise<boolean> =>
  whileOpen(async (signal) => {
    const { response } = await dialog.showMessageBox(window, {
      type: 'question',
      message: text.linkTitle,
      detail: address,
      buttons: [text.linkOpen, text.linkStay],
      defaultId: 1,
      cancelId: 1,
      signal,
    });
    return response === 0;
  }, false);
