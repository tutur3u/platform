import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getTranslations: vi.fn(),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: mocks.getTranslations,
}));

function compactLinks(links: (NavLink | null)[]) {
  return links.filter((link): link is NavLink => Boolean(link));
}

function flattenLinks(links: (NavLink | null)[]): NavLink[] {
  return compactLinks(links).flatMap((link) => [
    link,
    ...flattenLinks(link.children ?? []),
  ]);
}

describe('Infrastructure navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getTranslations.mockResolvedValue((key: string) => `t:${key}`);
  });

  it.each([
    [undefined, false],
    ['false', false],
    ['true', true],
  ] as const)(
    'gates provider credentials navigation for flag %s',
    async (value, visible) => {
      vi.stubEnv('ADMIN_AI_PROVIDERS_ENABLED', value);
      try {
        const { getNavigationLinks } = await import('./navigation');
        const links = flattenLinks(
          await getNavigationLinks({ personalOrWsId: 'internal' })
        );
        expect(
          links.some((link) => link.href === '/internal/ai/providers')
        ).toBe(visible);
      } finally {
        vi.unstubAllEnvs();
      }
    }
  );

  it.each([
    [false, 'true', false],
    [true, undefined, false],
    [true, 'true', true],
  ] as const)(
    'shows Canary access to access managers once it is on (%s, %s)',
    async (canManageAccess, value, visible) => {
      vi.stubEnv('DESKTOP_CANARY_ACCESS_ENABLED', value);
      try {
        const { getNavigationLinks } = await import('./navigation');
        const links = flattenLinks(
          await getNavigationLinks({
            canManageAccess,
            personalOrWsId: 'internal',
          })
        );
        expect(
          links.some((link) => link.href === '/internal/canary-access')
        ).toBe(visible);
      } finally {
        vi.unstubAllEnvs();
      }
    }
  );

  it.each([false, true])(
    'limits EASY navigation to role managers (%s)',
    async (canManageEasy) => {
      const { getNavigationLinks } = await import('./navigation');
      const links = flattenLinks(
        await getNavigationLinks({
          canManageEasy,
          personalOrWsId: 'internal',
        })
      );
      expect(links.some((link) => link.href === '/internal/easy')).toBe(
        canManageEasy
      );
    }
  );

  it('shows Meet event rooms only to platform admins', async () => {
    const { getNavigationLinks } = await import('./navigation');
    const hrefs = async (canManageMeetEventRooms: boolean) =>
      flattenLinks(
        await getNavigationLinks({
          canManageMeetEventRooms,
          personalOrWsId: 'internal',
        })
      ).map((link) => link.href);

    expect(await hrefs(false)).not.toContain('/internal/meet/event-rooms');
    expect(await hrefs(true)).toContain('/internal/meet/event-rooms');
  });

  it('shows AI credit grants only to operators who can grant', async () => {
    const { getNavigationLinks } = await import('./navigation');
    const links = async (canGrantAiCredits: boolean) =>
      flattenLinks(
        await getNavigationLinks({
          canGrantAiCredits,
          personalOrWsId: 'internal',
        })
      );

    const hrefs = (await links(true)).map((link) => link.href);
    expect(hrefs).toContain('/internal/credits');
    expect(hrefs.indexOf('/internal/credits')).toBe(
      hrefs.indexOf('/internal/ai-credits') + 1
    );
    expect((await links(false)).map((link) => link.href)).not.toContain(
      '/internal/credits'
    );
  });

  it('returns the expected full top-level operator groups', async () => {
    const { getNavigationLinks } = await import('./navigation');

    const links = compactLinks(
      await getNavigationLinks({ personalOrWsId: 'internal' })
    );

    expect(links.map((link) => link.title)).toEqual([
      't:infrastructure-tabs.overview',
      't:infrastructure-tabs.fleet',
      't:infrastructure-tabs.fleet_runs',
      't:infrastructure-tabs.devboxes',
      't:infrastructure-tabs.monitoring',
      't:infrastructure-navigation.groups.delivery.title',
      't:infrastructure-navigation.groups.integrations.title',
      't:infrastructure-navigation.groups.security.title',
      't:infrastructure-navigation.groups.ai_operations.title',
      't:infrastructure-navigation.groups.communications.title',
      't:infrastructure-navigation.groups.platform_admin.title',
    ]);
  });

  it('opens each sidebar section with fleet operations first', async () => {
    const { getNavigationLinks } = await import('./navigation');

    const links = compactLinks(
      await getNavigationLinks({ personalOrWsId: 'internal' })
    );

    expect(
      links
        .filter((link) => link.sectionLabel)
        .map((link) => [link.sectionLabel, link.href])
    ).toEqual([
      ['t:infrastructure-navigation.sections.fleet', '/internal/fleet'],
      ['t:infrastructure-navigation.sections.operate', '/internal/monitoring'],
      [
        't:infrastructure-navigation.sections.govern',
        '/internal/abuse-intelligence',
      ],
    ]);
  });

  it('covers key nested infrastructure operator routes', async () => {
    const { getNavigationLinks } = await import('./navigation');

    const allLinks = flattenLinks(
      await getNavigationLinks({ personalOrWsId: 'internal' })
    );
    const hrefs = allLinks.map((link) => link.href);

    expect(hrefs).toEqual(
      expect.arrayContaining([
        '/internal/monitoring/cron',
        '/internal/monitoring/health',
        '/internal/monitoring/resources',
        '/internal/ai-agents',
        '/internal/ai/whitelist/domains',
        '/internal/email-audit',
        '/internal/blocked-ips',
        '/internal/auth-recovery',
        '/internal/users',
        '/internal/workspaces',
        '/internal/workspaces/without-managers',
        '/internal/external-apps',
        '/internal/deployments',
        '/internal/mobile-deployment',
        '/internal/desktop-deployment',
        '/internal/app-coordination',
        '/internal/calendar-sync',
        '/internal/devboxes',
        '/internal/fleet',
        '/internal/fleet/jobs',
        '/internal/github-bot',
        '/internal/migrations',
        '/internal/cron/whitelist/domains',
      ])
    );
    expect(hrefs).not.toContain('/internal/internal-accounts');
  });

  it('only shows internal accounts when the permission is available', async () => {
    const { getNavigationLinks } = await import('./navigation');
    const allLinks = flattenLinks(
      await getNavigationLinks({
        canManageInternalAccounts: true,
        personalOrWsId: 'internal',
      })
    );

    expect(allLinks.map((link) => link.href)).toContain(
      '/internal/internal-accounts'
    );
  });

  it('only shows costs to viewers with finance access', async () => {
    const { getNavigationLinks } = await import('./navigation');
    const hrefs = async (canViewCosts: boolean) =>
      flattenLinks(
        await getNavigationLinks({ canViewCosts, personalOrWsId: 'internal' })
      ).map((link) => link.href);

    expect(await hrefs(true)).toContain('/internal/costs');
    expect(await hrefs(false)).not.toContain('/internal/costs');
  });

  it('only shows Mira channels to holders of the operator grant', async () => {
    const { getNavigationLinks } = await import('./navigation');
    const hrefs = async (canOperateMira: boolean) =>
      flattenLinks(
        await getNavigationLinks({ canOperateMira, personalOrWsId: 'internal' })
      ).map((link) => link.href);

    expect(await hrefs(true)).toContain('/internal/mira/channels');
    expect(await hrefs(false)).not.toContain('/internal/mira/channels');
  });

  it('uses translation keys for navigation titles and card descriptions', async () => {
    const { getInfrastructureNavigationCards, getNavigationLinks } =
      await import('./navigation');

    const allLinks = flattenLinks(
      await getNavigationLinks({ personalOrWsId: 'internal' })
    );
    const cards = await getInfrastructureNavigationCards({ wsId: 'internal' });

    expect(allLinks.every((link) => link.title.startsWith('t:'))).toBe(true);
    expect(cards.map((card) => card.description)).toEqual(
      expect.arrayContaining([
        't:infrastructure-navigation.groups.monitoring.description',
        't:infrastructure-navigation.groups.operations.description',
        't:infrastructure-navigation.groups.ai_operations.description',
      ])
    );
  });
});
