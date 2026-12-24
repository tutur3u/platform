import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app, BaseWindow, type DownloadItem, dialog } from 'electron';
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
    });
}

async function keep(
  window: BaseWindow,
  item: DownloadItem,
  held: string,
  ended: Promise<boolean>
): Promise<void> {
  const defaultPath = join(app.getPath('downloads'), item.getFilename());
  const ask = () => dialog.showSaveDialog(window, { defaultPath });
  const none = { canceled: true, filePath: '' };
  let hasChosen = false;
  // The place has to count until all of the download is there.
  const choose = async () => {
    const { canceled, filePath } = await whileHere(window, ask, none);
    hasChosen = !canceled && Boolean(filePath);
    return hasChosen && (await ended) ? filePath : null;
  };
  try {
    const path = await whileHere(window, choose, null);
    if (path) return await moveTo(held, path);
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

/** Moves the file, because Node's copy would lose the mark of a download. */
async function moveTo(held: string, path: string): Promise<void> {
  try {
    return renameSync(held, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
  }
  // Another disk. The older file stays until the new one is whole.
  const partial = `${path}.${randomUUID()}.partial`;
  const run = promisify(execFile);
  try {
    // Some disks keep no rights or times. Only the content has to be the same.
    await run('/bin/cp', ['-p', held, partial]).catch(() =>
      run('/usr/bin/cmp', ['-s', held, partial])
    );
    renameSync(partial, path);
  } finally {
    rmSync(partial, { force: true });
  }
}
