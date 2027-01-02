// Builds without RMIT Val omit it and its identity check from the archive.
import type { AppWindow } from './app-window.ts';
import { unsentTexts } from './chat/account.ts';
import { createEngineHost } from './engine/host.ts';
import type { LumenService } from './lumen/service.ts';
import type { accountServices as realAccountServices } from './val/account.ts';

export const accountServices: typeof realAccountServices = (
  service: () => LumenService | null,
  closeSearch: () => void,
  changed: (reason?: 'account') => void,
  _host: () => AppWindow | null,
  _plain = false,
  hooks?: {
    changing?(): void;
    renewed?(): void;
    changed?(person: string | null | undefined): void;
  }
) => {
  const kept = unsentTexts({
    renewed() {
      hooks?.renewed?.();
    },
    changing() {
      hooks?.changing?.();
      closeSearch();
    },
    changed() {
      const person = kept.person();
      if (hooks?.changed) hooks.changed(person);
      else changed('account');
    },
  });
  const library = createEngineHost({ service, account: kept });
  return { val: [], kept, library, chat: { kept } };
};
