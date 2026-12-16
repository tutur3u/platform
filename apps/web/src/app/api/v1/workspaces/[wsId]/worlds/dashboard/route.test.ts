import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from './route';

const { session, permissions } = vi.hoisted(() => ({
  session: vi.fn(),
  permissions: vi.fn(),
}));
vi.mock('next/server', () => ({ connection: vi.fn() }));
vi.mock('@tuturuuu/supabase/next/server', () => ({ createClient: vi.fn() }));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: session,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: permissions,
}));

const staff = {
  id: 'user',
  email: 'user@tuturuuu.com',
  email_confirmed_at: '2026-01-01T00:00:00Z',
  identities: [{ provider: 'email' }],
};
const wsId = '9dbb090f-e716-4836-82fe-1414174edd83';
function get(cookie = '') {
  return GET(
    new Request(
      'https://tuturuuu.com/api/v1/workspaces/personal/worlds/dashboard',
      {
        headers: {
          cookie,
          'x-user-email': staff.email,
          'x-staff-verified': 'true',
        },
      }
    ),
    { params: Promise.resolve({ wsId: 'personal' }) }
  );
}

async function denied(response: Response) {
  expect(response.status).toBe(403);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.text()).toBe('');
}

beforeEach(() => {
  vi.resetAllMocks();
  session.mockResolvedValue({ user: staff });
});

it.each([
  null,
  { ...staff, email: 'user@example.org' },
  { ...staff, email: 'user@xwf.tuturuuu.com' },
  { ...staff, email: 'user@tuturuuu.com.invalid' },
  { ...staff, email: 'user@other@tuturuuu.com' },
  { ...staff, email_confirmed_at: null },
  { ...staff, identities: [] },
  { ...staff, app_metadata: { qa_test: true } },
])('denies unverified staff before workspace lookup (%#)', async (user) => {
  session.mockResolvedValue({ user });
  await denied(await get());
  expect(permissions).not.toHaveBeenCalled();
});

it('honors the logout fence and fails closed on auth errors', async () => {
  await denied(await get('__Host-tuturuuu_app_signed_out=1'));
  expect(session).not.toHaveBeenCalled();
  session
    .mockResolvedValueOnce({ user: staff, authError: new Error() })
    .mockRejectedValueOnce(new Error());
  await denied(await get());
  await denied(await get());
  expect(permissions).not.toHaveBeenCalled();
});

it('returns the same denial for missing membership and lookup failures', async () => {
  permissions.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error());
  await denied(await get());
  await denied(await get());
});

it('requires the editor permission for the verified user and returns only the canonical ID', async () => {
  const containsPermission = vi
    .fn()
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true);
  permissions.mockResolvedValue({ wsId, containsPermission });
  await denied(await get());
  expect(permissions).toHaveBeenCalledWith({ wsId: 'personal', user: staff });
  expect(containsPermission).toHaveBeenCalledWith('manage_workspace_settings');
  const response = await get();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({ wsId });
});
