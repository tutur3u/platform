import type { PermissionId } from '@tuturuuu/types';
import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../../messages/en.json';
import viMessages from '../../../../messages/vi.json';

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

import { getNavigationLinks } from './navigation';

function createPermissions(granted: PermissionId[]): PermissionsResult {
  const allowed = new Set(granted);
  return {
    containsPermission: (permission) => allowed.has(permission),
    membershipType: 'MEMBER',
    permissions: granted,
    withoutPermission: (permission) => !allowed.has(permission),
    wsId: 'fixture',
  };
}

describe('topic schedule sidebar', () => {
  it.each([false, true])(
    'teacher flag %s controls the schedule child',
    async (teacherAssignmentsEnabled) => {
      const links = await getNavigationLinks({
        personalOrWsId: 'fixture',
        teacherAssignmentsEnabled,
      });
      const topic = links.find(
        (link) => link?.title === 'workspace-users-tabs.topic_announcements'
      );
      const schedule = topic?.children?.find(
        (link) => link?.href === '/fixture/users/topic-announcements/schedule'
      );
      expect(Boolean(schedule)).toBe(teacherAssignmentsEnabled);
    }
  );
});

describe('Contacts group sidebar', () => {
  it.each([false, true])(
    'shows Groups according to the resolved scope (%s)',
    async (canViewGroups) => {
      const links = await getNavigationLinks({
        canViewGroups,
        personalOrWsId: 'fixture',
        permissions: {
          containsPermission: () => false,
          membershipType: 'MEMBER',
          permissions: [],
          withoutPermission: () => true,
          wsId: 'fixture',
        },
      });
      expect(
        links.find((link) => link?.href === '/fixture/users/groups')?.disabled
      ).toBe(!canViewGroups);
      expect(
        links.find((link) => link?.href === '/fixture/users/groups/calendar')
          ?.disabled
      ).toBe(true);
    }
  );
});

describe('EASY staff parent portal sidebar', () => {
  it('shows the entry only when the workspace is enabled and staff has both required permissions', async () => {
    const links = await getNavigationLinks({
      parentPortalEnabled: true,
      permissions: createPermissions([
        'manage_users',
        'view_users_private_info',
      ]),
      personalOrWsId: 'fixture',
    });

    const entry = links.find(
      (link) => link?.href === '/fixture/users/parent-portal'
    );
    expect(entry).toMatchObject({
      href: '/fixture/users/parent-portal',
      title: 'workspace-users-tabs.parent_portal',
    });
    expect(entry?.disabled).toBeUndefined();
  });

  it('hides the entry for unrelated or disabled workspaces even for permitted staff', async () => {
    const defaultLinks = await getNavigationLinks({
      permissions: createPermissions([
        'manage_users',
        'view_users_private_info',
      ]),
      personalOrWsId: 'fixture',
    });
    const disabledLinks = await getNavigationLinks({
      parentPortalEnabled: false,
      permissions: createPermissions([
        'manage_users',
        'view_users_private_info',
      ]),
      personalOrWsId: 'fixture',
    });

    expect(
      defaultLinks.find((link) => link?.href === '/fixture/users/parent-portal')
    ).toBeUndefined();
    expect(
      disabledLinks.find(
        (link) => link?.href === '/fixture/users/parent-portal'
      )
    ).toBeUndefined();
  });

  it.each([
    ['no permissions object', undefined],
    ['empty permissions', createPermissions([])],
    ['manage_users only', createPermissions(['manage_users'])],
    [
      'view_users_private_info only',
      createPermissions(['view_users_private_info']),
    ],
  ])('hides the entry when staff has %s', async (_label, permissions) => {
    const links = await getNavigationLinks({
      parentPortalEnabled: true,
      permissions,
      personalOrWsId: 'fixture',
    });

    expect(
      links.find((link) => link?.href === '/fixture/users/parent-portal')
    ).toBeUndefined();
  });

  it.each([
    ['English', en, 'Parent Portal'],
    ['Vietnamese', viMessages, 'Cổng phụ huynh'],
  ])(
    'provides a localized %s Contacts tab label matching the parent portal title',
    (_locale, messages, expectedLabel) => {
      const label = messages['workspace-users-tabs'].parent_portal;
      expect(label).toBe(expectedLabel);
      expect(label.toLowerCase()).toBe(
        messages['parent-portal'].title.toLowerCase()
      );
    }
  );
});
