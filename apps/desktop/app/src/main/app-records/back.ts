import { type BaseWindow, dialog, type MessageBoxOptions } from 'electron';
import type { RecordApp } from '../../shared/app-records/changes.ts';
import { appLanguage } from '../language.ts';
import { whileOpen } from '../lock/state.ts';
import { whileHere } from '../still-here.ts';
import type { Earlier } from '../this-mac/place.ts';
import { copyQuestion, noCopy } from './back-text.ts';

/**
 * The person chooses a state to go back to, the newest first. Asked by the app
 * itself, so no page can choose one. Null: all of it stays as it is.
 */
export async function chooseCopy(
  window: BaseWindow | null,
  app: RecordApp,
  all: readonly Earlier[]
): Promise<Earlier | null> {
  if (!window) return null;
  const language = appLanguage();
  return whileOpen(async (signal) => {
    const show = async (box: MessageBoxOptions) => {
      const ask = () => dialog.showMessageBox(window, { ...box, signal });
      return (await whileHere(window, ask, null))?.response;
    };
    if (all.length === 0) await show(noCopy(app, language));
    for (const [at, copy] of all.entries()) {
      const box = copyQuestion(app, copy, [at, all.length], language);
      const button = await show(box);
      if (button === 1) return copy;
      // The third one goes on to the next copy.
      if (button !== 2) return null;
    }
    return null;
  }, null);
}
