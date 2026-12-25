import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { app, BaseWindow, type DownloadItem, dialog } from 'electron';
import { type Place, placeAt, putFile } from './put-file.ts';
import { whileHere } from './still-here.ts';
import { stringsFor } from './strings.ts';

/** In this app's own data, so another copy of the app can't need them. */
const heldFolder = () => join(app.getPath('userData'), 'Unsaved downloads');

/** What an app that ended early may have left. Before the first download. */
export function clearDownloads(): void {
  try {
    rmSync(heldFolder(), { recursive: true, force: true });
  } catch {
    console.warn('[download] An old one could not be cleared');
  }
}

/**
 * Asks where a download goes. Until the person has said so and all of it is
 * there, it stays in a private folder, which then goes away.
 */
export function saveDownload(
  event: { preventDefault(): void },
  item: DownloadItem
): void {
  const window = BaseWindow.getAllWindows().find((one) => !one.isDestroyed());
  if (!window) return event.preventDefault();
  let folder: string;
  try {
    mkdirSync(heldFolder(), { recursive: true, mode: 0o700 });
    folder = mkdtempSync(join(heldFolder(), 'one-'));
  } catch {
    console.warn('[download] There is no room to keep it');
    return event.preventDefault();
  }
  const held = join(folder, 'download');
  const ended = new Promise<boolean>((resolve) =>
    item.once('done', (_event, state) => resolve(state === 'completed'))
  );
  // Such a download would wait for somebody to resume it, and nobody can here.
  item.on('updated', (_event, state) => {
    if (state === 'interrupted' && item.canResume()) item.cancel();
  });
  item.setSavePath(held);
  const clear = () => rmSync(folder, { recursive: true, force: true });
  // The app doesn't wait for a download when it ends.
  app.once('quit', clear);
  void keep(window, item, held, ended)
    .catch(() => console.warn('[download] It could not be saved'))
    .finally(() => {
      app.removeListener('quit', clear);
      clear();
      void ended.then((isThere) => !isThere && clearLater(folder));
    });
}

/**
 * Chromium makes the folder of a download anew, if it is stopped right after
 * it began. It doesn't say when it has done so.
 */
function clearLater(folder: string): void {
  const again = () => {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      console.warn('[download] A folder stays until the next start');
    }
  };
  setTimeout(again, 1_000).unref();
}

async function keep(
  window: BaseWindow,
  item: DownloadItem,
  held: string,
  ended: Promise<boolean>
): Promise<void> {
  const { otherFileThere } = stringsFor(app.getLocale());
  let hasChosen = false;
  /** `message` says why it asks again. */
  const ask = async (
    defaultPath: string,
    message?: string
  ): Promise<Place | null> => {
    const { canceled, filePath } = await dialog.showSaveDialog(
      window,
      message ? { defaultPath, message } : { defaultPath }
    );
    // At once: only what lies there now may be replaced.
    return canceled || !filePath ? null : placeAt(filePath);
  };
  // The place has to count until all of the download is there.
  const choose = async (defaultPath: string, message?: string) => {
    const place = await whileHere(
      window,
      () => ask(defaultPath, message),
      null
    );
    hasChosen ||= place !== null;
    return place && (await ended) ? place : null;
  };
  try {
    let path = join(app.getPath('downloads'), item.getFilename());
    let message: string | undefined;
    for (;;) {
      const now = () => choose(path, message);
      const place = await whileHere(window, now, null);
      if (!place) break;
      if (await putFile(held, place)) return;
      if (window.isDestroyed()) break;
      path = place.path;
      message = otherFileThere;
    }
  } catch (error) {
    if (hasChosen) tellNotSaved(window);
    throw error;
  }
  if (hasChosen) tellNotSaved(window);
  // The app may be about to quit, so nothing here waits for the end.
  else if (item.getState() === 'progressing') item.cancel();
}

/** Someone pressed "Save", so they expect the file to be there. */
function tellNotSaved(window: BaseWindow): void {
  if (window.isDestroyed()) return;
  const { notSavedTitle, notSavedBody } = stringsFor(app.getLocale());
  dialog
    .showMessageBox(window, {
      type: 'warning',
      message: notSavedTitle,
      detail: notSavedBody,
    })
    .catch(() => {});
}
