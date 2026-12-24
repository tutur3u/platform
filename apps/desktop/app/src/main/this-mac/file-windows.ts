import { type BaseWindow, dialog } from 'electron';
import { isoDate } from '../../page/dates.ts';
import { whileHere } from '../still-here.ts';
import type { ExportKind } from './export.ts';

/** Asks where a copy of the planner goes. Without an answer it's empty. */
export async function askForPlace(
  window: BaseWindow,
  kind: ExportKind,
  message: string
): Promise<string> {
  const box = {
    defaultPath: `Tuturuuu ${isoDate(new Date())}.${kind}`,
    message,
    filters: [{ name: 'Tuturuuu', extensions: [kind] }],
  };
  const none = { canceled: true, filePath: '' };
  const ask = () => dialog.showSaveDialog(window, box);
  return (await whileHere(window, ask, none)).filePath;
}

/** Asks which copy to read. Without an answer there is none. */
export async function askForCopy(
  window: BaseWindow
): Promise<string | undefined> {
  const ask = () =>
    dialog.showOpenDialog(window, {
      properties: ['openFile'],
      filters: [{ name: 'Tuturuuu', extensions: ['jsonl'] }],
    });
  const none = { canceled: true, filePaths: [] };
  return (await whileHere(window, ask, none)).filePaths[0];
}
