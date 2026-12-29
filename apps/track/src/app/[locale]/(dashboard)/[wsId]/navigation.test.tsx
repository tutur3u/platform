import { expect, it, vi } from 'vitest';
import { getNavigationLinks } from './navigation';
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
it.each([true, false])(
  'includes Management only when approved (%s)',
  async (showManagement) => {
    const links = await getNavigationLinks({
      personalOrWsId: 'personal',
      showManagement,
    });
    expect(links.some((link) => link?.href === '/personal/management')).toBe(
      showManagement
    );
    expect(links.some((link) => link?.href === '/personal/timer')).toBe(true);
  }
);
