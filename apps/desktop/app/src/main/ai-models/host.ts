import { join } from 'node:path';
import { app, type BaseWindow, dialog } from 'electron';
import type { Language } from '../../page/dates.ts';
import type { ModelName } from '../../shared/ai-models.ts';
import { AI_KEYS_HERE } from '../key-window/key-apps.ts';
import { keyPlaceIn } from '../key-window/key-place.ts';
import { askForKey, type TypedKey } from '../key-window/key-window.ts';
import { appLanguage } from '../language.ts';
import { lockTurn, whileOpen } from '../lock/state.ts';
import type { LumenService } from '../lumen/service.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { passive } from '../settings/engine.ts';
import { ChatModel } from './chat-model.ts';
import { openedProject } from './project.ts';
import { type AiModelsHost, aiModelsTable } from './table.ts';
import { removalQuestion } from './words.ts';

/** What this part needs of the app. */
export type AiModelsApp = {
  lumen():
    | Pick<LumenService, 'session' | 'maySend' | 'maySendKey' | 'open'>
    | null
    | undefined;
  window(): BaseWindow | null;
  /** Lumen's folder of this app. */
  lumenFolder: string;
  language(): Language;
  chat: ChatModel;
  /** Tells every page of the app that something changed. */
  changed(): void;
  /** Whether this build saves keys. */
  hasKeys?: boolean;
};

export function aiModelsHost({
  lumen,
  window,
  lumenFolder,
  language,
  chat,
  changed,
  hasKeys = AI_KEYS_HERE,
}: AiModelsApp): AiModelsHost {
  return {
    hasKeys,
    engine: () => lumen()?.session ?? null,
    start: async () => (await lumen()?.open()) ?? false,
    project: (_page, engine) => openedProject(engine),
    // Lumen looks at the app's own files again. No Lumen means no.
    maySend: async () => (await lumen()?.maySend()) ?? false,
    maySendKey: async () => (await lumen()?.maySendKey()) ?? false,
    keyPlace: () => (hasKeys ? keyPlaceIn(lumenFolder) : null),
    lockTurn,
    // The lock closes both windows, and none opens over the lock.
    async askKey(question) {
      const over = window();
      if (over === null) return null;
      return whileOpen<TypedKey | null>(
        (signal) => askForKey(over, question, true, language(), signal),
        null
      );
    },
    async askRemoval(question) {
      const over = window();
      if (over === null) return false;
      return whileOpen(async (signal) => {
        const box = { ...removalQuestion(question, language()), signal };
        return (await dialog.showMessageBox(over, box)).response === 0;
      }, false);
    },
    chat,
    changed,
  };
}

/** One file for the whole app, so that Chat reads what Settings chose. */
export const chatModelIn = (folder: string) =>
  new ChatModel(join(folder, 'chat-model.json'));

/** The calls for Settings, and what Chat starts with. Read anew each time. */
export function aiModels(
  lumenFolder: string,
  now: () => {
    lumen: ReturnType<AiModelsApp['lumen']>;
    appWindow: { window: BaseWindow } | null;
    tellPages(): void;
  }
): { table: OwnTable; preferred(): ModelName | null } {
  const chat = chatModelIn(app.getPath('userData'));
  const host = aiModelsHost({
    lumen: () => now().lumen,
    window: () => now().appWindow?.window ?? null,
    lumenFolder,
    language: appLanguage,
    chat,
    changed: () => now().tellPages(),
  });
  return { table: aiModelsTable(passive(host)), preferred: () => chat.chosen };
}
