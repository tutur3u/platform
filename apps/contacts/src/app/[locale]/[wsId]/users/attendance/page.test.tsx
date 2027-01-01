import type { ReactElement } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  link: vi.fn(),
  permissions: vi.fn(),
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: async () => ({ id: 'actor-a' }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/components/workspace-wrapper', () => ({ default: () => null }));
vi.mock('@/components/feature-gate/workspace-feature-gate', () => ({
  WorkspaceFeatureForbiddenGate: () => null,
}));
vi.mock('@/lib/attendance-today', () => ({
  getWorkspaceTimezone: async () => 'Asia/Ho_Chi_Minh',
}));
vi.mock('@/lib/workspace', () => ({
  getContactsWorkspacePermissions: mocks.permissions,
  getContactsWorkspaceUserLink: mocks.link,
}));
vi.mock('./attendance-export-card', () => ({ default: () => null }));
vi.mock('./group-attendance-selector', () => ({ default: () => null }));

import { WorkspaceFeatureForbiddenGate } from '@/components/feature-gate/workspace-feature-gate';
import AttendanceNoAccess from './attendance-no-access';
import WorkspaceUserAttendancePage from './page';

type Wrapper = ReactElement<{
  children: (props: { wsId: string }) => Promise<ReactElement>;
}>;

async function render() {
  const wrapper = (await WorkspaceUserAttendancePage({
    params: Promise.resolve({ locale: 'en', wsId: 'ws-a' }),
  })) as Wrapper;
  return wrapper.props.children({ wsId: 'ws-a' });
}
const allow = (...allowed: string[]) =>
  mocks.permissions.mockResolvedValue({
    containsPermission: (permission: string) => allowed.includes(permission),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.link.mockResolvedValue({ virtual_user_id: 'person-a' });
  allow('check_user_attendance');
});

it('says so when a member may not check attendance', async () => {
  allow('update_user_attendance');
  expect((await render()).type).toBe(AttendanceNoAccess);

  mocks.permissions.mockResolvedValue(null);
  expect((await render()).type).toBe(AttendanceNoAccess);

  // Also without a contact of their own.
  mocks.link.mockResolvedValue(null);
  expect((await render()).type).toBe(AttendanceNoAccess);
  expect(mocks.createAdminClient).not.toHaveBeenCalled();
});

it('shows attendance with the permission', async () => {
  expect((await render()).type).not.toBe(AttendanceNoAccess);
  expect(mocks.createAdminClient).toHaveBeenCalledOnce();
});

it('names the missing permission', async () => {
  const gate = await AttendanceNoAccess();
  expect(gate.type).toBe(WorkspaceFeatureForbiddenGate);
  expect(gate.props).toEqual({
    description: 'no_access_description',
    title: 'no_access_title',
  });
});
