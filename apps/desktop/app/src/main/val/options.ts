import { prepareSlotFolder } from './private-folder.ts';
import { safeStorage } from 'electron';
import type { AppWindow } from '../app-window.ts';
import { LUMEN_OFFLINE } from '../config.ts';
import type { LumenService } from '../lumen/service.ts';
import { valHere } from './edition.ts';
import { askValKey } from './key-entry.ts';
import type { PersonalOptions } from './personal.ts';

const refuse = async (): Promise<never> => {
  throw new Error('This app keeps no Val key');
};
/** Val without a key: nothing here can seal, open, ask for or send one. */
const KEYLESS: PersonalOptions = {
  isKeyless: true,
  encryption: {
    isEncryptionAvailable: () => false,
    encryptStringAsync: refuse,
    decryptStringAsync: refuse,
  },
  prepare: async () => false,
  allowed: () => false,
  admit: async () => false,
  enter: async () => null,
};

export function personalOptions(
  plain: boolean,
  service: () => LumenService | null | undefined,
  window: () => AppWindow | null
): PersonalOptions | undefined {
  const edition = plain ? valHere() : null;
  if (!edition) return;
  if (edition === 'dev') return KEYLESS;
  return {
    encryption: safeStorage,
    prepare: prepareSlotFolder,
    allowed() {
      const host = window();
      return (
        !!host &&
        !LUMEN_OFFLINE &&
        !host.apps.isOffline() &&
        host.acceptsQuestions?.() === true
      );
    },
    async admit() {
      const lumen = service();
      return (
        !!lumen &&
        (await lumen.open()) &&
        (await lumen.maySendKey()) &&
        service() === lumen
      );
    },
    enter: askValKey,
  };
}
