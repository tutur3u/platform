import { join } from 'node:path';
import { app, type BaseWindow, dialog } from 'electron';
import type { Language } from '../../page/dates.ts';
import type { ModelName } from '../../shared/ai-models.ts';
import { AI_KEYS_HERE } from '../key-window/key-apps.ts';
import { hasKeychain } from '../key-window/default-keychain.ts';
import { keyPlaceIn } from '../key-window/key-place.ts';
import { watchRemoval } from '../key-window/removed-entry.ts';
import { askForKey, type TypedKey } from '../key-window/key-window.ts';
import { appLanguage } from '../language.ts';
import { lockTurn, whileOpen } from '../lock/state.ts';
import { dictationHost } from '../dictation/host.ts';
import { dictationTable } from '../dictation/table.ts';
import type { LumenService } from '../lumen/service.ts';
import { allowWork } from '../local-models/allow.ts';
import { localModelsHost } from '../local-models/host.ts';
import { localModelsTable } from '../local-models/table.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { passive } from '../settings/engine.ts';
import { ChatModel } from './chat-model.ts';
import { KeptKeys } from './kept-keys.ts';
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
  kept: KeptKeys;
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
  kept,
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
    hasKeychain,
    watchRemoval: (provider, id) => watchRemoval(lumenFolder, provider, id),
    lockTurn,
    // The lock closes both windows, and none opens over the lock.
    async askKey(question, until) {
      const over = window();
      if (over === null) return null;
      return whileOpen<TypedKey | null>(
        (signal) => askForKey(over, question, true, language(), signal, until),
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
    kept,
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
): { tables: OwnTable[]; preferred(): ModelName | null } {
  const chat = chatModelIn(app.getPath('userData'));
  const window = () => now().appWindow?.window ?? null;
  const host = aiModelsHost({
    lumen: () => now().lumen,
    window,
    lumenFolder,
    language: appLanguage,
    chat,
    kept: new KeptKeys(join(app.getPath('userData'), 'key-list.json')),
    changed: () => now().tellPages(),
  });
  allowWork(host.engine);
  const local = localModelsHost(host, {
    window,
    language: appLanguage,
    chosen: () => chat.chosen,
    folder: app.getPath('userData'),
  });
  return {
    tables: [
      aiModelsTable(passive(host)),
      localModelsTable(local),
      dictationTable(dictationHost(host, { window, language: appLanguage })),
    ],
    preferred: () => chat.chosen,
  };
}
