import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppSessionToken } from './app-session';
import {
  requireHiveAccess,
  requireHiveAdmin,
  resolveWebHiveAccess,
} from './hive-access';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: unknown[]) => mocks.createAdminClient(...args),
  createClient: (...args: unknown[]) => mocks.createClient(...args),
}));

function createAccessClient({
  member = null,
  memberError = null,
  role = null,
  roleError = null,
}: {
  member?: { enabled: boolean } | null;
  memberError?: { message: string } | null;
  role?: { allow_role_management: boolean; enabled: boolean } | null;
  roleError?: { message: string } | null;
} = {}) {
  return {
    from: vi.fn((table: string) => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi
            .fn()
            .mockResolvedValue(
              table === 'hive_members'
                ? { data: member, error: memberError }
                : { data: role, error: roleError }
            ),
        })),
      })),
    })),
  };
}

describe('shared Hive access helpers', () => {
  beforeEach(() => {
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
    mocks.createAdminClient.mockReset();
    mocks.createClient.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns 401 when no session is present', async () => {
    mocks.createClient.mockResolvedValue({
      auth: {
        getUser: vi
          .fn()
          .mockResolvedValue({ data: { user: null }, error: null }),
      },
    });

    const result = await requireHiveAccess(
      new NextRequest('https://tuturuuu.com/api/v1/hive/servers')
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('rejects non-Hive app-session tokens with 401', async () => {
    const { token } = createAppSessionToken({
      targetApp: 'learn',
      userId: '00000000-0000-4000-8000-000000000002',
    });

    const result = await requireHiveAccess(
      new NextRequest('https://tuturuuu.com/api/v1/hive/servers', {
        headers: { cookie: `tuturuuu_app_session=${token}` },
      })
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it('returns 403 for a signed-in user without Hive access', async () => {
    mocks.createClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: {
            user: {
              email: 'none@example.com',
              id: '00000000-0000-4000-8000-000000000003',
            },
          },
          error: null,
        }),
      },
    });
    mocks.createAdminClient.mockResolvedValue(createAccessClient());

    const result = await requireHiveAccess(
      new NextRequest('https://tuturuuu.com/api/v1/hive/servers')
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
  });

  it('rejects a read-only Hive member in requireHiveAdmin with 403', async () => {
    const { token } = createAppSessionToken({
      email: 'member@example.com',
      targetApp: 'hive',
      userId: '00000000-0000-4000-8000-000000000004',
    });
    mocks.createAdminClient.mockResolvedValue(
      createAccessClient({ member: { enabled: true } })
    );

    const req = new NextRequest('https://tuturuuu.com/api/v1/hive/servers', {
      headers: { cookie: `tuturuuu_app_session=${token}` },
    });
    const access = await requireHiveAccess(req);
    expect(access.ok).toBe(true);

    const admin = await requireHiveAdmin(req);
    expect(admin.ok).toBe(false);
    if (!admin.ok) expect(admin.response.status).toBe(403);
  });

  it('fails closed when membership or platform role lookup fails', async () => {
    const res = await resolveWebHiveAccess({
      sbAdmin: createAccessClient({
        roleError: { message: 'db down' },
      }) as never,
      userId: '00000000-0000-4000-8000-000000000005',
    });

    expect(res).toEqual({ error: true });
  });
});
