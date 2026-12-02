import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

import { getNavigationLinks } from './navigation';

describe('Meet workspace navigation links', () => {
  it('returns only plans and meetings without a duplicate top-nav settings item', async () => {
    const links = (
      await getNavigationLinks({ workspaceSlug: 'personal' })
    ).filter(Boolean);

    expect(
      links.map((link) => ({ href: link?.href, title: link?.title }))
    ).toEqual([
      { href: '/personal/plans', title: 'sidebar_tabs.plans' },
      { href: '/personal/meetings', title: 'sidebar_tabs.meetings' },
    ]);
    expect(links.some((link) => link?.href?.includes('/settings'))).toBe(false);
  });
});
