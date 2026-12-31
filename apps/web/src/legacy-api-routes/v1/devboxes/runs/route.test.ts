import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  createAppSessionUserMock,
  createAdminClientMock,
  createClientMock,
  getAppSessionTokenFromRequestMock,
  getPermissionsMock,
  resolveAuthenticatedSessionUserMock,
  verifyCliAccessTokenMock,
} = vi.hoisted(() => ({
  createAppSessionUserMock: vi.fn(),
  createAdminClientMock: vi.fn(),
  createClientMock: vi.fn(),
  getAppSessionTokenFromRequestMock: vi.fn(),
  getPermissionsMock: vi.fn(),
  resolveAuthenticatedSessionUserMock: vi.fn(),
  verifyCliAccessTokenMock: vi.fn(),
}));

vi.mock('@tuturuuu/auth/app-session', () => ({
  createAppSessionUser: createAppSessionUserMock,
  getAppSessionTokenFromRequest: getAppSessionTokenFromRequestMock,
}));

vi.mock('@tuturuuu/auth/cli-session', () => ({
  verifyCliAccessToken: verifyCliAccessTokenMock,
}));

vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: resolveAuthenticatedSessionUserMock,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: createAdminClientMock,
  createClient: createClientMock,
}));

const { limitKeyedCreateMock } = vi.hoisted(() => ({
  limitKeyedCreateMock: vi.fn(),
}));
vi.mock('@/lib/devboxes/rate-limits', () => ({
  limitDevboxKeyedCreate: limitKeyedCreateMock,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: getPermissionsMock,
}));

import { POST } from './route';

function createPermissionsResult(
  membershipType: 'GUEST' | 'MEMBER',
  permissions = ['manage_workspace_roles']
) {
  return {
    membershipType,
    permissions,
    containsPermission: (permission: string) =>
      permissions.includes(permission),
    withoutPermission: (permission: string) =>
      !permissions.includes(permission),
  };
}

function createRunRequest(body: unknown) {
  return new Request('http://localhost/api/v1/devboxes/runs', {
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  }) as NextRequest;
}

describe('devbox runs route', () => {
  const insertMock = vi.fn();
  const fromMock = vi.fn(() => ({
    insert: insertMock,
  }));

  beforeEach(() => {
    vi.clearAllMocks();
    getAppSessionTokenFromRequestMock.mockReturnValue(null);
    createAppSessionUserMock.mockImplementation(
      (claims: { email?: string | null; sub: string }) => ({
        email: claims.email ?? undefined,
        id: claims.sub,
      })
    );
    createClientMock.mockResolvedValue({});
    createAdminClientMock.mockResolvedValue({
      schema: vi.fn(() => ({
        from: fromMock,
      })),
    });
    insertMock.mockResolvedValue({ error: null });
    limitKeyedCreateMock.mockResolvedValue({ allowed: true, headers: {} });
  });

  it('rate limits keyed creates per actor before storage writes', async () => {
    resolveAuthenticatedSessionUserMock.mockResolvedValue({
      user: { id: 'user-1' },
    });
    getPermissionsMock.mockResolvedValue(createPermissionsResult('MEMBER'));
    const { NextResponse } = await import('next/server');
    limitKeyedCreateMock.mockResolvedValue(
      NextResponse.json({ message: 'Too Many Requests' }, { status: 429 })
    );

    const response = await POST(
      createRunRequest({
        command: ['echo', 'hi'],
        idempotencyKey: '7d0c3a9e-1f3b-4c55-9f1e-2a3b4c5d6e7f',
      })
    );

    expect(response.status).toBe(429);
    expect(limitKeyedCreateMock).toHaveBeenCalledWith('user-1');
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated requests', async () => {
    resolveAuthenticatedSessionUserMock.mockResolvedValue({ user: null });

    const response = await POST(
      createRunRequest({ command: ['bun', 'check'] })
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ message: 'Unauthorized' });
  });

  it('rejects root workspace guests', async () => {
    resolveAuthenticatedSessionUserMock.mockResolvedValue({
      user: { id: 'user-1' },
    });
    getPermissionsMock.mockResolvedValue(createPermissionsResult('GUEST'));

    const response = await POST(
      createRunRequest({ command: ['bun', 'check'] })
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      message: expect.stringContaining('full membership of the root workspace'),
    });
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it('accepts CLI app-session tokens for root workspace members', async () => {
    getAppSessionTokenFromRequestMock.mockReturnValue('ttr_app_access');
    verifyCliAccessTokenMock.mockReturnValue({
      claims: {
        email: 'agent@example.com',
        sub: 'user-1',
      },
      ok: true,
    });
    getPermissionsMock.mockResolvedValue(createPermissionsResult('MEMBER'));

    const request = createRunRequest({ command: ['bun', 'check'] });
    const response = await POST(request);

    expect(response.status).toBe(201);
    expect(createClientMock).not.toHaveBeenCalled();
    expect(resolveAuthenticatedSessionUserMock).not.toHaveBeenCalled();
    expect(verifyCliAccessTokenMock).toHaveBeenCalledWith('ttr_app_access');
    expect(getPermissionsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        user: expect.objectContaining({ id: 'user-1' }),
      })
    );
  });

  it('rejects non-CLI platform app-session tokens without Supabase fallback', async () => {
    getAppSessionTokenFromRequestMock.mockReturnValue('ttr_app_generic');
    verifyCliAccessTokenMock.mockReturnValue({
      error: 'App session missing required scope',
      ok: false,
    });
    resolveAuthenticatedSessionUserMock.mockResolvedValue({
      user: { id: 'fallback-user' },
    });

    const response = await POST(
      createRunRequest({ command: ['bun', 'check'] })
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ message: 'Unauthorized' });
    expect(createClientMock).not.toHaveBeenCalled();
    expect(resolveAuthenticatedSessionUserMock).not.toHaveBeenCalled();
    expect(getPermissionsMock).not.toHaveBeenCalled();
  });

  it('rejects invalid CLI app-session tokens without Supabase fallback', async () => {
    getAppSessionTokenFromRequestMock.mockReturnValue('ttr_app_invalid');
    verifyCliAccessTokenMock.mockReturnValue({
      error: 'Invalid app session',
      ok: false,
    });
    resolveAuthenticatedSessionUserMock.mockResolvedValue({
      user: { id: 'fallback-user' },
    });

    const response = await POST(
      createRunRequest({ command: ['bun', 'check'] })
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ message: 'Unauthorized' });
    expect(createClientMock).not.toHaveBeenCalled();
    expect(resolveAuthenticatedSessionUserMock).not.toHaveBeenCalled();
    expect(getPermissionsMock).not.toHaveBeenCalled();
  });

  it('rejects blocked host-destructive commands before storage writes', async () => {
    resolveAuthenticatedSessionUserMock.mockResolvedValue({
      user: { id: 'user-1' },
    });
    getPermissionsMock.mockResolvedValue(createPermissionsResult('MEMBER'));

    const response = await POST(
      createRunRequest({ command: ['rm', '-rf', '/'] })
    );

    expect(response.status).toBe(400);
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it('restricts remote runner maintenance to infrastructure admins', async () => {
    resolveAuthenticatedSessionUserMock.mockResolvedValue({
      user: { id: 'user-1' },
    });
    getPermissionsMock.mockResolvedValue(createPermissionsResult('MEMBER', []));

    const response = await POST(
      createRunRequest({
        command: ['__ttr_restart_agent_v1__'],
        workload: 'maintenance',
      })
    );

    expect(response.status).toBe(403);
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it('allows an infrastructure admin to restart a runner', async () => {
    resolveAuthenticatedSessionUserMock.mockResolvedValue({
      user: { id: 'user-1' },
    });
    getPermissionsMock.mockResolvedValue(createPermissionsResult('MEMBER'));

    const response = await POST(
      createRunRequest({
        command: ['__ttr_restart_agent_v1__'],
        workload: 'maintenance',
      })
    );

    expect(response.status).toBe(201);
    expect(fromMock).toHaveBeenCalledWith('devbox_runs');
  });

  it('rejects Docker host-mount escape commands before storage writes', async () => {
    resolveAuthenticatedSessionUserMock.mockResolvedValue({
      user: { id: 'user-1' },
    });
    getPermissionsMock.mockResolvedValue(createPermissionsResult('MEMBER'));

    const response = await POST(
      createRunRequest({
        command: [
          'docker',
          'run',
          '--mount',
          'type=bind,source=/,target=/host',
          'ubuntu',
        ],
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message:
        'Docker host mounts outside the devbox workspace are not allowed.',
    });
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });

  it('creates an auto-lease run for root workspace members', async () => {
    resolveAuthenticatedSessionUserMock.mockResolvedValue({
      user: { id: 'user-1' },
    });
    getPermissionsMock.mockResolvedValue(createPermissionsResult('MEMBER'));

    const response = await POST(
      createRunRequest({
        command: ['bun', 'sb:reset'],
        keep: true,
        leaseMode: 'auto',
        previewPorts: [7803],
      })
    );

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      lease: { status: 'active' },
      run: { command: ['bun', 'sb:reset'], status: 'queued' },
    });
    expect(fromMock).toHaveBeenCalledWith('devbox_leases');
    expect(fromMock).toHaveBeenCalledWith('devbox_runs');
  });

  it('returns an actionable readiness error when devbox tables are missing', async () => {
    resolveAuthenticatedSessionUserMock.mockResolvedValue({
      user: { id: 'user-1' },
    });
    getPermissionsMock.mockResolvedValue(createPermissionsResult('MEMBER'));
    insertMock.mockResolvedValueOnce({
      error: {
        message:
          "Could not find the table 'private.devbox_leases' in the schema cache",
      },
    });

    const response = await POST(
      createRunRequest({ command: ['bun', '--version'] })
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      message: expect.stringContaining(
        'Remote devboxes are not ready: Supabase is missing private devbox tables'
      ),
    });
  });
});
