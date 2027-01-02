import { type BaseWindow, dialog, shell } from 'electron';
import { DOWNLOAD_URL } from './config.ts';
import { isLocked, whileOpen } from './lock/state.ts';
import type { Strings } from './strings.ts';

export type DownloadOffer = {
  /** False if nobody can see it now. The app tries again later. */
  show(window?: BaseWindow): boolean;
  /** Takes it away without an answer. Resolves once the app waits no more. */
  close(): Promise<void>;
};

export function createDownloadOffer(text: Strings): DownloadOffer {
  let shown: { closes: AbortController; gone: Promise<void> } | null = null;
  return {
    show(window) {
      if (!window || isLocked()) return false;
      if (shown) return true;
      const closes = new AbortController();
      const box = {
        type: 'info' as const,
        message: text.updateTitle,
        detail: text.updateBody,
        buttons: [text.download, text.later],
        defaultId: 0,
        cancelId: 1,
      };
      const gone = whileOpen(async (locks) => {
        const signal = AbortSignal.any([locks, closes.signal]);
        const { response } = await dialog.showMessageBox(window, {
          ...box,
          signal,
        });
        return response === 0 && !closes.signal.aborted;
      }, false)
        .then((yes) => (yes ? shell.openExternal(DOWNLOAD_URL) : undefined))
        .catch(() => {
          console.warn('[updater] The download page could not be opened');
        })
        .finally(() => {
          shown = null;
        });
      shown = { closes, gone };
      return true;
    },
    async close() {
      shown?.closes.abort();
      await shown?.gone;
    },
  };
}
