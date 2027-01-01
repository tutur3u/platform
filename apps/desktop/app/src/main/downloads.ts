import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { app, BaseWindow, type DownloadItem, dialog } from 'electron';
import { whenOpen, whileOpen } from './lock/state.ts';
import { type Place, placeAt, putFile } from './put-file.ts';
import { whileHere } from './still-here.ts';
import { appText } from './language.ts';

/** In this app's own data, so another copy of the app can't need them. */
const heldFolder = () => join(app.getPath('userData'), 'Unsaved downloads');

/** Those that are not there yet. */
const running = new Set<DownloadItem>();
/** The person has ended these, so nobody says that they are not saved. */
const calledOff = new WeakSet<DownloadItem>();
export const isDownloading = (): boolean => running.size > 0;
/** Offline mode comes on. The person has been asked. */
export function stopDownloads(): void {
  for (const item of [...running]) {
    calledOff.add(item);
    item.cancel();
  }
}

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
  running.add(item);
  void ended.then(() => running.delete(item));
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
  const { otherFileThere } = appText;
  let hasChosen = false;
  const stop = () => {
    if (item.getState() === 'progressing') item.cancel();
  };
  /**
   * Quitting and closing count until all of the download is there. `message`
   * says why it asks again.
   */
  const choose = async (defaultPath: string, message?: string) => {
    const box = message ? { defaultPath, message } : { defaultPath };
    // A lock counts until "Save": whoever unlocks the app may be somebody else.
    // What was chosen before it runs to its end.
    const place = await whileOpen(async (locked) => {
      locked.addEventListener('abort', stop);
      const chosen = await whileHere<Place | null>(
        window,
        async () => {
          const answer = await dialog.showSaveDialog(window, box);
          const { canceled, filePath } = answer;
          // At once: only what lies there now may be replaced.
          return canceled || !filePath ? null : placeAt(filePath);
        },
        null
      );
      hasChosen ||= chosen !== null;
      return chosen;
    }, null);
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
    if (hasChosen) void tellNotSaved(window);
    throw error;
  }
  if (calledOff.has(item)) return;
  if (hasChosen) void tellNotSaved(window);
  // The app may be about to quit, so nothing here waits for the end.
  else stop();
}

/** Someone pressed "Save", so they expect the file to be there. */
async function tellNotSaved(window: BaseWindow): Promise<void> {
  // Never over the locked window. If it locks again meanwhile, the box goes.
  await whenOpen();
  if (window.isDestroyed()) return;
  const { notSavedTitle, notSavedBody } = appText;
  await whileOpen(async (signal) => {
    await dialog.showMessageBox(window, {
      type: 'warning',
      message: notSavedTitle,
      detail: notSavedBody,
      signal,
    });
  }, undefined).catch(() => {});
}
