import { join } from 'node:path';
import { type BaseWindow, dialog } from 'electron';
import type { Language } from '../../page/dates.ts';
import type { ModelName } from '../../shared/ai-models.ts';
import type { LumenHost } from '../ai-models/open-lumen.ts';
import { whileOpen } from '../lock/state.ts';
import { KeptDownloads } from './kept-downloads.ts';
import type { LocalModelsHost } from './table.ts';
import { deleteQuestion, yesQuestion } from './words.ts';

/** The same way to Lumen as for models and keys, and the questions of this part. */
export function localModelsHost(
  { engine, project, maySend, changed }: LumenHost,
  {
    window,
    language,
    chosen,
    folder,
  }: {
    window(): BaseWindow | null;
    language(): Language;
    chosen(): ModelName | null;
    /** The app's own folder. */
    folder: string;
  }
): LocalModelsHost {
  /** The lock closes the question, and none opens over the lock. */
  const ask = async (
    question: ReturnType<typeof deleteQuestion>
  ): Promise<boolean> => {
    const over = window();
    if (over === null) return false;
    return whileOpen(async (signal) => {
      const box = { ...question, signal };
      return (await dialog.showMessageBox(over, box)).response === 0;
    }, false);
  };
  return {
    ...{ engine, project, maySend, changed, chosen },
    askDelete: (question) => ask(deleteQuestion(question, language())),
    askYes: (question) => ask(yesQuestion(question, language())),
    downloads: new KeptDownloads(join(folder, 'model-downloads.json')),
  };
}
