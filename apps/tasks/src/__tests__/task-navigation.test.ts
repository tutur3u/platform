import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

describe('tasks app navigation', () => {
  it('exposes autonomous task intelligence as first-class destinations', async () => {
    const { getNavigationLinks } =
      await import('@/app/[locale]/(dashboard)/[wsId]/navigation');

    const links = await getNavigationLinks({ personalOrWsId: 'workspace-1' });

    expect(links).toHaveLength(10);
    // One sidebar level: task destinations sit beside Tasks, not in a submenu.
    expect(links.every((link) => !link?.children)).toBe(true);
    expect(links[0]).toMatchObject({
      href: '/workspace-1/tasks',
      aliases: [
        '/workspace-1/tasks/*',
        '/workspace-1/boards',
        '/workspace-1/boards/*',
      ],
      excludePaths: ['/workspace-1/tasks/new'],
    });
    expect(links[1]).toMatchObject({
      href: '/workspace-1/tasks/new',
      matchExact: true,
    });
    expect(links[2]).toMatchObject({
      href: '/workspace-1/cycles',
      matchExact: true,
      disabled: true,
    });
    expect(links[3]).toMatchObject({
      href: '/workspace-1/cycles/planning',
      aliases: ['/workspace-1/cycles/planning/*'],
      disabled: true,
    });
    expect(links[4]).toMatchObject({
      href: '/workspace-1/calendar',
      aliases: ['/workspace-1/calendar/*'],
    });
    expect(links[5]).toBeNull();
    for (const [index, route] of [
      [6, 'progress'],
      [7, 'goals'],
      [8, 'analytics'],
      [9, 'leaderboard'],
    ] as const) {
      expect(links[index]).toMatchObject({
        href: `/workspace-1/${route}`,
        aliases: [`/workspace-1/${route}/*`],
      });
    }
    expect(
      links.some(
        (link) =>
          typeof link?.openSettingsDialog === 'object' &&
          link.openSettingsDialog.tab === 'workspace_members'
      )
    ).toBe(false);
  });

  it('enables Cycles only for members who can manage projects', async () => {
    const { getNavigationLinks } =
      await import('@/app/[locale]/(dashboard)/[wsId]/navigation');

    const links = await getNavigationLinks({
      personalOrWsId: 'workspace-1',
      access: { canManageCycles: true },
    });

    expect(links[2]).toMatchObject({
      href: '/workspace-1/cycles',
      disabled: false,
    });
    expect(links[3]).toMatchObject({
      href: '/workspace-1/cycles/planning',
      disabled: false,
    });
  });

  it('highlights exactly one sidebar entry for each task route', async () => {
    const [{ getNavigationLinks }, { isNavLinkActive }] = await Promise.all([
      import('@/app/[locale]/(dashboard)/[wsId]/navigation'),
      import('@tuturuuu/ui/custom/nav-link-matching'),
    ]);

    const links = (
      await getNavigationLinks({
        personalOrWsId: 'workspace-1',
        access: { canManageCycles: true },
      })
    ).filter((link) => link !== null);
    const activeHrefs = (pathname: string) =>
      links
        .filter((link) => isNavLinkActive(link, pathname))
        .map((link) => link.href);

    expect(activeHrefs('/workspace-1/tasks')).toEqual(['/workspace-1/tasks']);
    expect(activeHrefs('/workspace-1/tasks/task-1')).toEqual([
      '/workspace-1/tasks',
    ]);
    expect(activeHrefs('/workspace-1/boards/board-1')).toEqual([
      '/workspace-1/tasks',
    ]);
    expect(activeHrefs('/workspace-1/tasks/new')).toEqual([
      '/workspace-1/tasks/new',
    ]);
    expect(activeHrefs('/workspace-1/cycles')).toEqual(['/workspace-1/cycles']);
    expect(activeHrefs('/workspace-1/cycles/planning')).toEqual([
      '/workspace-1/cycles/planning',
    ]);
  });
});
