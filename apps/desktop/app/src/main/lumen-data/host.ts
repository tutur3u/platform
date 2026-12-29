import { dialog } from 'electron';
import type { AppWindow } from '../app-window.ts';
import { chooseFile } from '../choose-file.ts';
import { Failed } from '../engine/calls.ts';
import type { EngineHost } from '../engine/host.ts';
import { whileOpen } from '../lock/state.ts';
import { appLanguage } from '../language.ts';
import type { DataHost } from './work.ts';

/** The questions and the windows of the system, over the app's own window. */
export function dataHost(
  engine: EngineHost,
  appWindow: () => AppWindow | null
): DataHost {
  return {
    ...engine,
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
    get language() {
      return appLanguage();
    },
  };
}
