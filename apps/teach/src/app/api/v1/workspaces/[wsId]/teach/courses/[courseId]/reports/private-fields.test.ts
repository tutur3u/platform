import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
  rows: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        context: unknown,
        params: Promise<unknown>
      ) => Promise<Response>
    ) =>
    (request: NextRequest, context: { params: Promise<unknown> }) =>
      handler(request, {}, context.params),
}));
vi.mock('@tuturuuu/education-core/teach/api', () => ({
  getTeachActorWorkspaceUserId: vi.fn(),
  requireTeachWorkspaceAccess: async () => {
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      limit: async () => ({ data: mocks.rows, error: null }),
    };
    return {
      normalizedWsId: 'workspace-a',
      sbAdmin: { schema: () => ({ from: () => query }) },
    };
  },
  validateTeachCourse: async () => ({ id: 'course-a' }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (permission: string) =>
      mocks.permissions.includes(permission),
  }),
}));

import { GET } from './route';

const courseId = 'c1960000-0000-4000-8000-000000000021';

async function getReport(permissions: string[]) {
  mocks.permissions = permissions;
  mocks.rows = [
    {
      id: 'report-a',
      user_display_name: 'student@example.invalid',
      user_email: 'student@example.invalid',
      user_full_name: 'Synthetic Student',
      user_id: 'person-a',
    },
  ];
  const response = await GET(
    new NextRequest('https://example.invalid/reports'),
    { params: Promise.resolve({ courseId, wsId: 'workspace-a' }) }
  );
  expect(response.status).toBe(200);
  return (await response.json()).data[0];
}

it('returns no address without view_users_private_info', async () => {
  const report = await getReport(['view_user_groups_reports']);
  expect(JSON.stringify(report)).not.toContain('@');
  expect(report.user).toEqual({
    display_name: null,
    email: null,
    full_name: 'Synthetic Student',
    id: 'person-a',
  });
});

it('returns the address with view_users_private_info', async () => {
  const report = await getReport([
    'view_user_groups_reports',
    'view_users_private_info',
  ]);
  expect(report.user_email).toBe('student@example.invalid');
  expect(report.user.email).toBe('student@example.invalid');
});
