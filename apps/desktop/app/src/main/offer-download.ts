import { type BaseWindow, dialog, shell } from 'electron';
import { DOWNLOAD_URL } from './config.ts';
import { isLocked, whileOpen } from './lock/state.ts';
import type { Strings } from './strings.ts';

/** False if nobody can see it now. The app tries again later. */
export function offerDownload(text: Strings, window?: BaseWindow): boolean {
  if (!window || isLocked()) return false;
  const box = {
    type: 'info' as const,
    message: text.updateTitle,
    detail: text.updateBody,
    buttons: [text.download, text.later],
    defaultId: 0,
    cancelId: 1,
  };
  void whileOpen(
    async (signal) =>
      (await dialog.showMessageBox(window, { ...box, signal })).response === 0,
    false
  )
    .then((yes) => (yes ? shell.openExternal(DOWNLOAD_URL) : undefined))
    .catch(() => {
      console.warn('[updater] The download page could not be opened');
    });
  return true;
}
