vi.mock('@tuturuuu/supabase/next/user', () => ({
  getVerifiedAuthUser: mocks.verified,
}));
const staff = {
  id: 'user-1',
  email: 'member@tuturuuu.com',
  email_confirmed_at: '2026-01-01',
  identities: [{ provider: 'email', identity_data: {} }],
};

/** @vitest-environment jsdom */

import { render, screen } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TimeTrackerManagementPage from './page';

const mocks = vi.hoisted(() => ({
  verified: vi.fn(),
  getPermissions: vi.fn(),
  getGroupedSessionsPaginated: vi.fn(),
  getSatelliteAppSessionUser: vi.fn(),
  getTimeTrackingStats: vi.fn(),
  createAdminClient: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NOT_FOUND');
  }),
}));

vi.mock('next/server', () => ({ connection: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getSatelliteAppSessionUser,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));
vi.mock('@tuturuuu/utils/email/client', () => ({
  isValidTuturuuuEmail: () => true,
}));
vi.mock('@/lib/time-tracking-helper', () => ({
  getGroupedSessionsPaginated: mocks.getGroupedSessionsPaginated,
  getTimeTrackingStats: mocks.getTimeTrackingStats,
}));
vi.mock('@/components/workspace-wrapper', () => ({ default: vi.fn() }));
vi.mock('./client', () => ({
  default: ({ wsId }: { wsId: string }) => <div>Management {wsId}</div>,
}));

describe('TimeTrackerManagementPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verified.mockResolvedValue(staff);
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (permission: string) =>
        permission === 'manage_time_tracking_requests',
    });
    mocks.getSatelliteAppSessionUser.mockResolvedValue({
      email: 'member@tuturuuu.com',
      id: 'user-1',
    });
    mocks.getGroupedSessionsPaginated.mockResolvedValue({
      data: [],
      pagination: { limit: 20, page: 1, pages: 0, total: 0 },
    });
    mocks.getTimeTrackingStats.mockResolvedValue(undefined);
    mocks.createAdminClient.mockResolvedValue({ client: 'admin' });
  });

  it('stops a non-staff account before returning the workspace tree', async () => {
    mocks.verified.mockResolvedValue({
      ...staff,
      app_metadata: { qa_test: true },
    });
    await expect(
      TimeTrackerManagementPage({
        params: Promise.resolve({ wsId: 'personal' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NOT_FOUND');
    expect(mocks.getGroupedSessionsPaginated).not.toHaveBeenCalled();
    expect(mocks.getTimeTrackingStats).not.toHaveBeenCalled();
  });

  it.each([
    ['other permissions only', { containsPermission: () => false }],
    ['no place in the workspace', null],
  ])('stops staff with %s before loading data', async (_label, permissions) => {
    mocks.getPermissions.mockResolvedValue(permissions);
    await expect(
      TimeTrackerManagementPage({
        params: Promise.resolve({ wsId: 'workspace-1' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NOT_FOUND');
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      user: { email: 'member@tuturuuu.com', id: 'user-1' },
      wsId: 'workspace-1',
    });
    expect(mocks.getGroupedSessionsPaginated).not.toHaveBeenCalled();
    expect(mocks.getTimeTrackingStats).not.toHaveBeenCalled();
  });

  it('renders management for a root member in the selected workspace', async () => {
    const page = (await TimeTrackerManagementPage({
      params: Promise.resolve({ wsId: 'workspace-1' }),
      searchParams: Promise.resolve({}),
    })) as ReactElement<{
      children: (value: { wsId: string }) => Promise<ReactNode>;
    }>;
    const content = await page.props.children({ wsId: 'workspace-1' });
    render(content);

    expect(screen.getByText('Management workspace-1')).toBeTruthy();
    expect(mocks.notFound).not.toHaveBeenCalled();
    expect(mocks.getGroupedSessionsPaginated).toHaveBeenCalledWith(
      'workspace-1',
      'day',
      expect.objectContaining({ limit: 20, page: 1 }),
      { client: 'admin' },
      { viewerUserId: 'user-1', admin: { client: 'admin' } }
    );
    expect(mocks.getTimeTrackingStats).toHaveBeenCalledWith(
      'workspace-1',
      undefined,
      { client: 'admin' }
    );
  });
});
