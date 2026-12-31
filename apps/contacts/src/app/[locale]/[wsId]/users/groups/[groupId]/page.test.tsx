import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  allowed: [] as string[],
  courseManaged: false,
  scope: null as string[] | null,
}));

vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/server-cache', () => ({
  getCachedGroupCourseManagedStatus: async () => mocks.courseManaged,
  getCachedGroupRow: async () => ({ id: 'group-a' }),
}));
vi.mock('@/lib/workspace', () => ({
  getContactsGroupScope: async () => mocks.scope,
  getContactsWorkspaceAccess: async () => ({
    permissions: {
      containsPermission: (permission: string) =>
        mocks.allowed.includes(permission),
    },
  }),
}));
vi.mock('@/components/workspace-wrapper', () => ({
  default: ({
    children,
  }: {
    children: (props: { groupId: string; wsId: string }) => unknown;
  }) => children({ groupId: 'group-a', wsId: 'ws-a' }),
}));
vi.mock('./_components/card-skeletons', () => ({
  GroupOverviewSkeleton: () => null,
}));
vi.mock('./_components/group-overview', () => ({ GroupOverview: () => null }));

import UserGroupDetailsPage from './page';

async function canManageGroupMembers() {
  const page = (await UserGroupDetailsPage({
    params: Promise.resolve({ groupId: 'group-a', locale: 'en', wsId: 'ws-a' }),
    searchParams: Promise.resolve({}),
  })) as ReactElement<{
    children: [ReactElement<{ canManageGroupMembers: boolean }>];
  }>;
  return page.props.children[0].props.canManageGroupMembers;
}

describe('who may change the members and managers of a group', () => {
  beforeEach(() => {
    mocks.allowed = [];
    mocks.courseManaged = false;
    mocks.scope = null;
  });

  it.each([
    ['update_user_groups', false, true],
    ['update_user_groups', true, false],
    ['manage_courses', false, true],
    ['manage_courses', true, true],
    ['view_user_groups', false, false],
    ['manage_payroll', false, false],
  ])('with %s, course group %s: %s', async (permission, course, expected) => {
    mocks.allowed = [permission];
    mocks.courseManaged = course;
    expect(await canManageGroupMembers()).toBe(expected);
  });

  it('keeps a group outside the own groups closed', async () => {
    mocks.allowed = ['update_user_groups'];
    mocks.scope = ['group-b'];
    await expect(canManageGroupMembers()).rejects.toThrow('not found');
  });
});
