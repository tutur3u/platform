import { type BaseWindow, dialog } from 'electron';
import type { RecordApp } from '../../shared/app-records/changes.ts';
import { appLanguage } from '../language.ts';
import { whileOpen } from '../lock/state.ts';
import { whileHere } from '../still-here.ts';
import { deleteQuestion, emptyQuestion } from './delete-text.ts';
import type { Counted } from './records.ts';

export async function sureToDelete(
  window: BaseWindow | null,
  app: RecordApp,
  count: Counted
): Promise<boolean> {
  return isSure(window, deleteQuestion(app, count, appLanguage()));
}

export async function sureToEmpty(
  window: BaseWindow | null,
  app: RecordApp,
  count: number
): Promise<boolean> {
  return isSure(window, emptyQuestion(app, count, appLanguage()));
}

/** Asked by the app itself, so no page can answer for the person. */
async function isSure(
  window: BaseWindow | null,
  box: ReturnType<typeof deleteQuestion>
): Promise<boolean> {
  if (!window) return false;
  return whileOpen(async (signal) => {
    const ask = () => dialog.showMessageBox(window, { ...box, signal });
    return (await whileHere(window, ask, null))?.response === 1;
  }, false);
}
