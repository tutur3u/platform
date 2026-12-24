import { type BaseWindow, dialog } from 'electron';
import type { Strings } from './strings.ts';

/** A page that never answers must not keep the window open. */
export const CLOSE_LIMIT_MS = 3_000;

/** The reload clears the pressed button, so the email field works again. */
export function suggestEmail(
  window: BaseWindow,
  text: Strings,
  reload: () => unknown
): void {
  void dialog
    .showMessageBox(window, {
      type: 'info',
      message: text.browserSignInTitle,
      detail: text.browserSignInBody,
    })
    .then(reload, () => {});
}

/** True if the person leaves a page that holds unsaved text. */
export const askToLeave = (window: BaseWindow, text: Strings): boolean =>
  dialog.showMessageBoxSync(window, {
    type: 'warning',
    message: text.unsavedTitle,
    detail: text.unsavedBody,
    buttons: [text.stay, text.leave],
    defaultId: 0,
    cancelId: 0,
  }) === 1;
