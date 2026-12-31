import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const { access, read } = vi.hoisted(() => ({
  access: { manages: false, member: true },
  read: vi.fn(async (..._args: unknown[]) => ({ data: [], pagination: {} })),
}));
beforeEach(() => {
  read.mockClear();
  Object.assign(access, { manages: false, member: true });
});
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    user: { id: 'staff', email: 'staff@tuturuuu.com' },
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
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
  verifyWorkspaceMembershipType: async () => ({ ok: access.member }),
  getPermissions: async () => ({
    containsPermission: () => access.manages,
    withoutPermission: () => !access.manages,
  }),
}));
vi.mock('@/lib/time-tracking-helper', () => ({
  getGroupedSessionsPaginated: read,
}));
it('SR-270 denies root members without time-tracking management before exporting', async () => {
  const { GET } = await import('./route');
  expect(
    (await GET(new NextRequest('http://localhost/api/time-tracking/export')))
      .status
  ).toBe(403);
  expect(read).not.toHaveBeenCalled();
});

it('refuses a creator without membership before exporting', async () => {
  Object.assign(access, { manages: true, member: false });
  const { GET } = await import('./route');
  expect(
    (await GET(new NextRequest('http://localhost/api/time-tracking/export')))
      .status
  ).toBe(403);
  expect(read).not.toHaveBeenCalled();
});
it.each([
  ['1000', 200],
  ['0', 100],
  ['many', 100],
])('reads the limit %s as %i', async (limit, expected) => {
  access.manages = true;
  const { GET } = await import('./route');
  const response = await GET(
    new NextRequest(`http://localhost/api/time-tracking/export?limit=${limit}`)
  );
  expect(response.status).toBe(200);
  expect(read.mock.calls[0]?.[2]).toMatchObject({ limit: expected });
});

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
