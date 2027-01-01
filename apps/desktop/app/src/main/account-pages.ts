import type { OwnPages } from './pages/own-pages.ts';
import type { SettingsPages } from './pages/settings-pages.ts';

/** What the pages of the app hear while the sign-in changes, and after it. */
export const accountPages = (host: {
  pages(): Pick<OwnPages, 'item' | 'changed'> | null | undefined;
  settings(): Pick<SettingsPages, 'changed'> | null;
  /** The page of this app shows a workspace of the account now. */
  isPlaced?(app: string): boolean;
  /** The alarm of Track, which belongs to one account. */
  clock?: { clear(): void; refresh(): void };
  /** Every page forgets what it knows and asks again. */
  tell(reason: 'account'): void;
}) => ({
  changing() {
    host.clock?.clear();
    host.settings()?.changed('changing');
    const pages = host.pages();
    if (
      pages &&
      (['habits', 'track', 'home'].includes(pages.item) ||
        host.isPlaced?.(pages.item))
    )
      pages.changed('changing');
  },
  renewed() {
    host.clock?.refresh();
    host.settings()?.changed('account');
    host.pages()?.changed();
  },
  /**
   * Also when the sign-in cannot be read. That is an answer, not a change that
   * goes on: Settings opens and says so, and each call still refuses by itself.
   */
  changed: () => host.tell('account'),
});
