import type { OwnPages } from './pages/own-pages.ts';
import type { SettingsPages } from './pages/settings-pages.ts';

/** What the pages of the app hear while the sign-in changes, and after it. */
export const accountPages = (host: {
  pages(): Pick<OwnPages, 'item' | 'changed'> | null | undefined;
  settings(): Pick<SettingsPages, 'changed'> | null;
  /** Every page forgets what it knows and asks again. */
  tell(reason: 'account'): void;
}) => ({
  changing() {
    host.settings()?.changed('changing');
    const pages = host.pages();
    if (pages?.item === 'habits' || pages?.item === 'home')
      pages.changed('changing');
  },
  renewed() {
    host.settings()?.changed('account');
    host.pages()?.changed();
  },
  /**
   * Also when the sign-in cannot be read. That is an answer, not a change that
   * goes on: Settings opens and says so, and each call still refuses by itself.
   */
  changed: () => host.tell('account'),
});
