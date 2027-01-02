import { type BaseWindow, dialog } from 'electron';
import { appLanguage } from '../language.ts';
import { whileOpen } from '../lock/state.ts';
import type { ValService } from './actions.ts';
import { valRemovalQuestion } from './words.ts';

export function confirmVal(
  window: () => BaseWindow | null
): ValService['confirm'] {
  return (removal, signal) =>
    whileOpen(async (lock) => {
      const parent = window();
      if (!parent || signal.aborted) return false;
      const result = await dialog.showMessageBox(parent, {
        ...valRemovalQuestion(removal, appLanguage()),
        signal: AbortSignal.any([lock, signal]),
      });
      return !signal.aborted && result.response === 1;
    }, false);
}
