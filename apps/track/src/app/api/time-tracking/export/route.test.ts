import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  read: vi.fn(async (..._args: unknown[]) => ({ data: [], pagination: {} })),
  verifyMembership: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: unknown[]) => unknown) => (request: unknown) =>
      handler(request, { user: { id: 'staff' }, supabase: {} }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/supabase/next/user', () => ({
  getVerifiedAuthUser: async () => ({
    id: 'staff',
    email: 'staff@tuturuuu.com',
    email_confirmed_at: '2026-01-01',
    identities: [{ provider: 'email', identity_data: {} }],
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  verifyWorkspaceMembershipType: mocks.verifyMembership,
}));
vi.mock('@/lib/time-tracking-helper', () => ({
  getGroupedSessionsPaginated: mocks.read,
}));

import { GET } from './route';

const send = (query = '') =>
  (GET as unknown as (request: NextRequest) => Promise<Response>)(
    new NextRequest(`https://app.test/api/time-tracking/export${query}`)
  );

describe('time tracking export', () => {
  const allowed = {
    containsPermission: (permission: string) =>
      permission === 'manage_time_tracking_requests',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyMembership.mockResolvedValue({ ok: true });
  });

  it.each([[{ containsPermission: () => false }], [null]])(
    'refuses staff who may not manage time tracking',
    async (permissions) => {
      mocks.getPermissions.mockResolvedValue(permissions);
      expect((await send()).status).toBe(403);
      expect(mocks.read).not.toHaveBeenCalled();
    }
  );

  it('refuses staff without membership', async () => {
    mocks.getPermissions.mockResolvedValue(allowed);
    mocks.verifyMembership.mockResolvedValue({ ok: false });
    expect((await send()).status).toBe(403);
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it.each([
    ['1000', 200],
    ['0', 100],
    ['many', 100],
  ])('reads the limit %s as %i', async (limit, expected) => {
    mocks.getPermissions.mockResolvedValue(allowed);
    expect((await send(`?limit=${limit}`)).status).toBe(200);
    expect(mocks.read.mock.calls[0]?.[2]).toMatchObject({ limit: expected });
  });

  it('exports for staff who may', async () => {
    mocks.getPermissions.mockResolvedValue(allowed);
    expect((await send()).status).toBe(200);
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      user: { id: 'staff' },
      wsId: ROOT_WORKSPACE_ID,
    });
    expect(mocks.read).toHaveBeenCalledOnce();
  });
});
