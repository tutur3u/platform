import { constants, open } from 'node:fs/promises';
import { join } from 'node:path';
import { app, type BaseWindow, dialog, type OpenDialogOptions } from 'electron';
import { whileOpen } from '../lock/state.ts';
import { writeBeside } from '../pages/save-file.ts';
import { whileHere } from '../still-here.ts';
import type { LookFiles } from './calls.ts';

const KINDS = [{ name: 'Tuturuuu', extensions: ['json'] }];

/** A name for a file, whatever the theme is called. */
export const fileName = (name: string) =>
  `${name.replace(/[^\p{L}\p{M}\p{N} _-]/gu, '').trim() || 'theme'}.json`;

/** The windows of the system in which a person chooses a file. */
export function lookFiles(window: () => BaseWindow | null): LookFiles {
  return {
    async open(most) {
      const over = window();
      if (!over) return null;
      const box: OpenDialogOptions = {
        properties: ['openFile'],
        filters: KINDS,
      };
      const none = { canceled: true, filePaths: [] };
      const { canceled, filePaths } = await whileOpen(
        () => whileHere(over, () => dialog.showOpenDialog(over, box), none),
        none
      );
      const [path] = filePaths;
      if (canceled || !path) return null;
      try {
        // Without waiting: a pipe opens only once something writes to it.
        const file = await open(
          path,
          constants.O_RDONLY | constants.O_NONBLOCK
        );
        try {
          // A folder or a pipe has no text, and a pipe would never end.
          if (!(await file.stat()).isFile()) return 'no-theme';
          const bytes = Buffer.alloc(most + 1);
          const { bytesRead } = await file.read(bytes, 0, most + 1, 0);
          return bytesRead > most
            ? 'no-theme'
            : bytes.toString('utf8', 0, bytesRead);
        } finally {
          await file.close();
        }
      } catch {
        return 'no-theme';
      }
    },
    async save(name, text) {
      const over = window();
      if (!over) return false;
      const box = {
        defaultPath: join(app.getPath('downloads'), fileName(name)),
        filters: KINDS,
      };
      const none = { canceled: true, filePath: '' };
      const { canceled, filePath } = await whileOpen(
        () => whileHere(over, () => dialog.showSaveDialog(over, box), none),
        none
      );
      if (canceled || !filePath) return false;
      await writeBeside(filePath, text);
      return true;
    },
  };
}
