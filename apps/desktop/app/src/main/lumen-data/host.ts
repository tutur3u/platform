import { statfs } from 'node:fs/promises';
import { app, dialog, type OpenDialogOptions } from 'electron';
import type { AppWindow } from '../app-window.ts';
import { chooseFile } from '../choose-file.ts';
import { Failed } from '../engine/calls.ts';
import type { EngineHost } from '../engine/host.ts';
import { whileOpen } from '../lock/state.ts';
import { appLanguage } from '../language.ts';
import { visibleForStart } from '../settings/engine.ts';
import { whileHere } from '../still-here.ts';
import type { DataHost } from './work.ts';

/** The questions and the windows of the system, over the app's own window. */
export function dataHost(
  engine: EngineHost,
  appWindow: () => AppWindow | null
): DataHost {
  return {
    ...engine,
    // As everywhere: only a window in front can start it.
    start: (current = () => true) =>
      engine.start(() => visibleForStart(appWindow()) && current()),
    async ask({ message, detail, buttons }) {
      const window = appWindow()?.window;
      if (!window) return false;
      return whileOpen(async (signal) => {
        const { response } = await dialog.showMessageBox(window, {
          type: 'question',
          message,
          detail,
          buttons,
          // Return says no, so that a key pressed by habit agrees to nothing.
          defaultId: 1,
          cancelId: 1,
          signal,
        });
        return response === 0;
      }, false);
    },
    async choose(name, extensions) {
      try {
        return await chooseFile(appWindow(), name, extensions);
      } catch {
        // The window has begun to close.
        throw new Failed('cancelled');
      }
    },
    async open(extensions) {
      const window = appWindow()?.window;
      if (!window) return null;
      const box: OpenDialogOptions = {
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Tuturuuu', extensions }],
      };
      const none = { canceled: true, filePaths: [] };
      const { canceled, filePaths } = await whileOpen(
        () => whileHere(window, () => dialog.showOpenDialog(window, box), none),
        none
      );
      return canceled ? null : filePaths;
    },
    async tell({ message, detail }) {
      const window = appWindow()?.window;
      if (!window) return;
      await whileOpen(async (signal) => {
        const box = { type: 'info' as const, message, detail, signal };
        await dialog.showMessageBox(window, box);
      }, undefined);
    },
    async free(folder) {
      try {
        const { bavail, bsize } = await statfs(folder);
        return bavail * bsize;
      } catch {
        return null;
      }
    },
    folder: app.getPath('userData'),
    get language() {
      return appLanguage();
    },
  };
}
