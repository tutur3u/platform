import { type BaseWindow, dialog, systemPreferences } from 'electron';
import type { Language } from '../../page/dates.ts';
import type { LumenHost } from '../ai-models/open-lumen.ts';
import { openInSystemBrowser } from '../computer.ts';
import { whileOpen } from '../lock/state.ts';
import { microphone } from './microphone.ts';
import type { DictationHost } from './table.ts';
import { deniedQuestion, downloadQuestion, removeQuestion } from './words.ts';

const MICROPHONE_SETTINGS =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone';

/** The same way to Lumen as for models and keys, and the questions of this part. */
export function dictationHost(
  { engine, project, maySend, changed }: LumenHost,
  { window, language }: { window(): BaseWindow | null; language(): Language }
): DictationHost {
  /** The lock closes the question, and none opens over the lock. */
  const ask = async (
    question: ReturnType<typeof downloadQuestion>
  ): Promise<boolean> => {
    const over = window();
    if (over === null) return false;
    return whileOpen(async (signal) => {
      const box = { ...question, signal };
      return (await dialog.showMessageBox(over, box)).response === 0;
    }, false);
  };
  return {
    ...{ engine, project, maySend, changed },
    askDownload: (question) => ask(downloadQuestion(question, language())),
    askRemove: (question) => ask(removeQuestion(question, language())),
    async mayListen() {
      if (process.platform !== 'darwin') return true;
      const before = systemPreferences.getMediaAccessStatus('microphone');
      if (await systemPreferences.askForMediaAccess('microphone')) return true;
      // The first time the person has just said no to macOS itself.
      if (
        before !== 'not-determined' &&
        (await ask(deniedQuestion(language())))
      )
        openInSystemBrowser(MICROPHONE_SETTINGS);
      return false;
    },
    allow: (page) => microphone.allow(page),
  };
}
