import { join } from 'node:path';
import { app, dialog } from 'electron';
import type { AppWindow } from './app-window.ts';
import { whileOpen } from './lock/state.ts';
import { whileHere } from './still-here.ts';

/** Where to save what a page made. macOS itself asks before it replaces a file. */
export async function chooseFile(
  appWindow: AppWindow | null,
  name: string,
  extensions: string[]
): Promise<string | null> {
  const window = appWindow?.window;
  if (!window) return null;
  return whileOpen(async () => {
    const ask = () =>
      dialog.showSaveDialog(window, {
        defaultPath: join(app.getPath('downloads'), name),
        filters: [{ name: extensions[0]?.toUpperCase() ?? '', extensions }],
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      });
    const answer = await whileHere(window, ask, null);
    // The page then says that nothing was saved, if it is still there.
    if (!answer) throw new Error('The window has begun to close');
    return answer.filePath || null;
  }, null);
}
