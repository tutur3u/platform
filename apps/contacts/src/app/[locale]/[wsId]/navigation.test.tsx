import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

import { getNavigationLinks } from './navigation';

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
