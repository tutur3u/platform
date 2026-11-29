import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { describe, expect, it } from 'vitest';
import { buildCommandActions } from '@/components/command/utils/command-actions';
import { flattenNavigation } from '@/components/command/utils/use-navigation-data';
import { filterDashboardNavigationLinks } from './navigation-visibility';
import { createSidebarAppLinks, type SidebarAppSlug } from './sidebar-apps';

const SIDEBAR_APP_SLUGS: readonly SidebarAppSlug[] = [
  'ai',
  'calendar',
  'chat',
  'contacts',
  'documents',
  'drive',
  'finance',
  'forms',
  'hive',
  'inventory',
  'mail',
  'meet',
  'mind',
  'shortener',
  'tasks',
  'tools',
  'track',
];

function createSidebarTitles() {
  return Object.fromEntries(
    SIDEBAR_APP_SLUGS.map((slug) => [slug, `title-${slug}`])
  ) as Record<SidebarAppSlug, string>;
}

describe('filterDashboardNavigationLinks', () => {
  it('removes gated links before command actions are built', () => {
    const links: (NavLink | null)[] = [
      {
        title: 'Root',
        href: '/root',
        requireRootWorkspace: true,
      },
      {
        title: 'Production Hidden',
        href: '/hidden',
        disableOnProduction: true,
      },
      {
        title: 'Employee',
        href: '/employee',
        requireRootMember: true,
      },
      {
        id: 'ai_lab',
        title: 'AI Lab',
        href: '/ai-lab',
        requiredWorkspaceTier: {
          requiredTier: 'PRO',
        },
      },
      {
        id: 'chat',
        title: 'Chat',
        href: '/chat',
        requiredWorkspaceTier: {
          alwaysShow: true,
          requiredTier: 'PLUS',
        },
      },
      {
        id: 'tasks',
        title: 'Tasks',
        href: '/tasks',
      },
    ];

    const visibleLinks = filterDashboardNavigationLinks(links, {
      currentWsId: 'workspace-1',
      prodMode: true,
      userEmail: 'member@example.com',
      workspaceTier: 'FREE',
    });
    const flattened = flattenNavigation(visibleLinks);

    expect(visibleLinks).toEqual([
      expect.objectContaining({
        href: '/chat',
        tempDisabled: true,
      }),
      expect.objectContaining({ href: '/tasks' }),
    ]);
    expect(flattened.map((item) => item.href)).toEqual(['/tasks']);
    expect(
      buildCommandActions(flattened).map((action) => action.targetHref)
    ).not.toContain('/chat');
  });

  it('keeps entitled root and tier-gated links navigable', () => {
    const links: (NavLink | null)[] = [
      {
        title: 'Root',
        href: '/root',
        requireRootWorkspace: true,
      },
      {
        id: 'ai_lab',
        title: 'AI Lab',
        href: '/ai-lab',
        requiredWorkspaceTier: {
          requiredTier: 'PRO',
        },
      },
    ];

    const visibleLinks = filterDashboardNavigationLinks(links, {
      currentWsId: ROOT_WORKSPACE_ID,
      prodMode: true,
      userEmail: 'member@tuturuuu.com',
      workspaceTier: 'PRO',
    });

    expect(flattenNavigation(visibleLinks).map((item) => item.href)).toEqual([
      '/root',
      '/ai-lab',
    ]);
    expect(visibleLinks[1]).toHaveProperty('requiredWorkspaceTier', undefined);
  });

  it('keeps single-child parents when flattening is disabled', () => {
    const links: (NavLink | null)[] = [
      {
        children: [{ href: '/personal/tasks/boards', title: 'Boards' }],
        href: '/personal/tasks',
        title: 'Tasks',
      },
    ];

    const visibleLinks = filterDashboardNavigationLinks(links, {
      currentWsId: 'personal',
      flattenSingleChild: false,
      prodMode: true,
      userEmail: 'member@example.com',
      workspaceTier: 'FREE',
    });

    expect(visibleLinks).toEqual([
      expect.objectContaining({
        children: [expect.objectContaining({ title: 'Boards' })],
        href: '/personal/tasks',
        title: 'Tasks',
      }),
    ]);
  });

  it('filters disabled personal-journal out of tier-gated documents children in a FREE team workspace', () => {
    const appLinks = createSidebarAppLinks({
      ENABLE_AI_ONLY: false,
      documentsPageTitles: {
        notes: 'Notes',
        personalJournal: 'Personal journal',
        whiteboards: 'Whiteboards',
      },
      hasSecret: () => true,
      isMailUser: false,
      isPersonal: false,
      personalOrWsId: 'team-ws',
      resolvedWorkspaceId: '22222222-2222-4222-8222-222222222222',
      rootWorkspaceId: ROOT_WORKSPACE_ID,
      titles: createSidebarTitles(),
      withoutPermission: () => false,
    });

    const visibleLinks = filterDashboardNavigationLinks(appLinks, {
      currentWsId: '22222222-2222-4222-8222-222222222222',
      prodMode: true,
      userEmail: 'member@example.com',
      workspaceTier: 'FREE',
    });
    const documents = visibleLinks.find((link) => link?.id === 'documents');

    expect(documents?.children?.map((child) => child?.href)).toEqual([
      '/team-ws/documents',
      '/team-ws/notes',
    ]);
    expect(
      documents?.children?.some((child) =>
        child?.href?.endsWith('/personal-journal')
      )
    ).toBe(false);
  });

  it('keeps alwaysShow upgrade-locked parents even when tier-gated children are filtered out', () => {
    const links: (NavLink | null)[] = [
      {
        id: 'pro_suite',
        title: 'Pro Suite',
        href: '/team-ws/pro-suite',
        requiredWorkspaceTier: {
          alwaysShow: true,
          requiredTier: 'PRO',
        },
        children: [
          {
            title: 'Pro Child',
            href: '/team-ws/pro-suite/child',
            requiredWorkspaceTier: {
              requiredTier: 'PRO',
            },
          },
        ],
      },
    ];

    const visibleLinks = filterDashboardNavigationLinks(links, {
      currentWsId: 'team-ws',
      prodMode: true,
      userEmail: 'member@example.com',
      workspaceTier: 'FREE',
    });

    expect(visibleLinks).toEqual([
      expect.objectContaining({
        id: 'pro_suite',
        tempDisabled: true,
        children: [],
      }),
    ]);
  });
});
