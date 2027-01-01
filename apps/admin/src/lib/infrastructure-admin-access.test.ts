import { createCliAppSession } from '@tuturuuu/auth/cli-session';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
  getSatelliteAppSessionUser: vi.fn(),
  isRequiredMfaAppSessionAllowed: vi.fn(),
}));

vi.mock('@tuturuuu/utils/required-mfa-app-session', () => ({
  isRequiredMfaAppSessionAllowed: mocks.isRequiredMfaAppSessionAllowed,
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getSatelliteAppSessionUser,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));

describe('Infrastructure admin access', () => {
  const user = { email: 'admin@tuturuuu.com', id: 'user-1' };

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getSatelliteAppSessionUser.mockResolvedValue(user);
    mocks.createAdminClient.mockResolvedValue({ from: vi.fn() });
  });

  it('rejects a root member without the requested infrastructure permission', async () => {
    mocks.getPermissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: vi.fn().mockReturnValue(false),
    });
    const { authorizeInfrastructureAdminRequest } =
      await import('./infrastructure-admin-access');

    const result = await authorizeInfrastructureAdminRequest(
      'manage_workspace_roles'
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      user,
      wsId: ROOT_WORKSPACE_ID,
    });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('preserves access for root users with the requested permission', async () => {
    mocks.getPermissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: vi.fn(
        (permission: string) => permission === 'manage_workspace_roles'
      ),
    });
    const { authorizeInfrastructureAdminRequest } =
      await import('./infrastructure-admin-access');

    const result = await authorizeInfrastructureAdminRequest(
      'manage_workspace_roles'
    );

    expect(result.ok).toBe(true);
    expect(mocks.createAdminClient).toHaveBeenCalledWith({ noCookie: true });
  });

  it('accepts any matching permission when multiple permissions are allowed', async () => {
    mocks.getPermissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: vi.fn(
        (permission: string) => permission === 'manage_workspace_secrets'
      ),
    });
    const { authorizeInfrastructureAdminRequest } =
      await import('./infrastructure-admin-access');

    const result = await authorizeInfrastructureAdminRequest([
      'manage_workspace_roles',
      'manage_workspace_secrets',
    ]);

    expect(result.ok).toBe(true);
    expect(mocks.createAdminClient).toHaveBeenCalledWith({ noCookie: true });
  });

  it('rejects non-root workspace owners', async () => {
    const targetPermissions = {
      membershipType: 'MEMBER',
      containsPermission: vi.fn(
        (permission: string) => permission === 'manage_workspace_secrets'
      ),
    };
    const rootPermissions = {
      membershipType: 'MEMBER',
      containsPermission: vi.fn().mockReturnValue(false),
    };
    mocks.getPermissions.mockImplementation(async ({ wsId }) =>
      wsId === ROOT_WORKSPACE_ID ? rootPermissions : targetPermissions
    );
    const { authorizeInfrastructureWorkspaceSecretsRequest } =
      await import('./infrastructure-admin-access');

    const result = await authorizeInfrastructureWorkspaceSecretsRequest();

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.getPermissions).toHaveBeenCalledTimes(1);
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      user,
      wsId: ROOT_WORKSPACE_ID,
    });
  });

  it('rejects root workspace members without secret-management permissions', async () => {
    mocks.getPermissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: vi.fn().mockReturnValue(false),
    });
    const { authorizeInfrastructureWorkspaceSecretsRequest } =
      await import('./infrastructure-admin-access');

    const result = await authorizeInfrastructureWorkspaceSecretsRequest();

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each(['manage_workspace_secrets', 'manage_workspace_roles'])(
    'admits root MEMBER %s administrators under SR-385',
    async (rootPermission) => {
      const targetPermissions = {
        membershipType: 'MEMBER',
        containsPermission: vi.fn().mockReturnValue(false),
      };
      const rootPermissions = {
        membershipType: 'MEMBER',
        containsPermission: vi.fn(
          (permission: string) => permission === rootPermission
        ),
      };
      mocks.getPermissions.mockImplementation(async ({ wsId }) =>
        wsId === ROOT_WORKSPACE_ID ? rootPermissions : targetPermissions
      );
      const { authorizeInfrastructureWorkspaceSecretsRequest } =
        await import('./infrastructure-admin-access');

      const result = await authorizeInfrastructureWorkspaceSecretsRequest();

      expect(result.ok).toBe(true);
      expect(mocks.createAdminClient).toHaveBeenCalledWith({ noCookie: true });
    }
  );
});

describe('Infrastructure Bearer session authorization', () => {
  beforeEach(() => vi.resetAllMocks());
  it('checks the root permission for the verified Bearer actor', async () => {
    const user = { id: '11111111-1111-4111-8111-111111111111' };
    const getUser = vi.fn().mockResolvedValue({ data: { user }, error: null });
    mocks.createAdminClient.mockResolvedValue({ auth: { getUser } });
    mocks.getPermissions.mockResolvedValue({
      containsPermission: vi.fn().mockReturnValue(true),
      membershipType: 'MEMBER',
    });
    const { authorizeInfrastructureAdminRequest } =
      await import('./infrastructure-admin-access');
    const result = await authorizeInfrastructureAdminRequest(
      'view_infrastructure',
      true,
      new Request('https://infrastructure.tuturuuu.com', {
        headers: { Authorization: 'Bearer fixture-session' },
      })
    );
    expect(result.ok).toBe(true);
    expect(getUser).toHaveBeenCalledWith('fixture-session');
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      user,
      wsId: ROOT_WORKSPACE_ID,
    });
    expect(mocks.getSatelliteAppSessionUser).not.toHaveBeenCalled();
  });
  it('denies a verified Bearer guest of the root workspace', async () => {
    const user = { id: '22222222-2222-4222-8222-222222222222' };
    mocks.createAdminClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user }, error: null }),
      },
    });
    mocks.getPermissions.mockResolvedValue({
      containsPermission: vi.fn().mockReturnValue(true),
      membershipType: 'GUEST',
    });
    const { authorizeInfrastructureAdminRequest } =
      await import('./infrastructure-admin-access');
    const result = await authorizeInfrastructureAdminRequest(
      'view_infrastructure',
      true,
      new Request('https://infrastructure.tuturuuu.com', {
        headers: { Authorization: 'Bearer fixture-session' },
      })
    );
    expect(result.ok).toBe(false);
  });
  it.each(['Basic invalid', 'Bearer invalid'])(
    'never falls back from rejected %s to a cookie',
    async (authorization) => {
      mocks.createAdminClient.mockResolvedValue({
        auth: {
          getUser: vi.fn().mockResolvedValue({
            data: { user: null },
            error: { status: 401 },
          }),
        },
      });
      mocks.getSatelliteAppSessionUser.mockResolvedValue({
        id: 'cookie-actor',
      });
      const { authorizeInfrastructureAdminRequest } =
        await import('./infrastructure-admin-access');
      expect(
        (
          await authorizeInfrastructureAdminRequest(
            'view_infrastructure',
            true,
            new Request('https://infrastructure.tuturuuu.com', {
              headers: { Authorization: authorization, Cookie: 'valid=cookie' },
            })
          )
        ).ok
      ).toBe(false);
      expect(mocks.getSatelliteAppSessionUser).not.toHaveBeenCalled();
      expect(mocks.getPermissions).not.toHaveBeenCalled();
    }
  );
});

describe('Infrastructure request credential boundary', () => {
  const user = { id: '33333333-3333-4333-8333-333333333333' };
  const getUser = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    getUser.mockResolvedValue({ data: { user }, error: null });
    mocks.createAdminClient.mockResolvedValue({ auth: { getUser } });
    mocks.getSatelliteAppSessionUser.mockResolvedValue(user);
    mocks.getPermissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: vi.fn(
        (permission: string) => permission === 'view_infrastructure'
      ),
    });
  });

  async function authorize(authorization?: string) {
    const { authorizeInfrastructureAdminRequest } =
      await import('./infrastructure-admin-access');
    const headers = new Headers({ cookie: 'eligible=synthetic-session' });
    if (authorization !== undefined)
      headers.set('authorization', authorization);
    return authorizeInfrastructureAdminRequest(
      'view_infrastructure',
      true,
      new Request('https://infrastructure.tuturuuu.com/api/workspaces', {
        headers,
      })
    );
  }

  it('admits the eligible cookie when no Authorization header is sent', async () => {
    const result = await authorize();
    expect(result.ok).toBe(true);
    expect(mocks.getSatelliteAppSessionUser).toHaveBeenCalledExactlyOnceWith(
      'infra'
    );
    expect(getUser).not.toHaveBeenCalled();
  });

  it.each(['', 'Bearer', 'Bearer  invalid', 'Bearer invalid extra'])(
    'rejects Authorization %j with 401 and no cookie fallback',
    async (authorization) => {
      const result = await authorize(authorization);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.response.status).toBe(401);
      expect(mocks.getSatelliteAppSessionUser).not.toHaveBeenCalled();
      expect(getUser).not.toHaveBeenCalled();
      expect(mocks.getPermissions).not.toHaveBeenCalled();
    }
  );

  it.each([
    [
      'a root guest',
      { membershipType: 'GUEST', containsPermission: () => true },
    ],
    [
      'an unknown membership',
      { membershipType: undefined, containsPermission: () => true },
    ],
    [
      'a member without the permission',
      { membershipType: 'MEMBER', containsPermission: () => false },
    ],
    ['a missing permission result', null],
  ])('denies %s with 403', async (_, permissions) => {
    mocks.getPermissions.mockResolvedValue(permissions);
    const result = await authorize('Bearer eyJbuildInfo');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
    expect(getUser).toHaveBeenCalledExactlyOnceWith('eyJbuildInfo');
  });
});

describe('Infrastructure ttr session authorization', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const getUser = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'synthetic-test-secret');
    getUser.mockResolvedValue({ data: { user: null }, error: new Error() });
    mocks.createAdminClient.mockResolvedValue({ auth: { getUser } });
    mocks.isRequiredMfaAppSessionAllowed.mockResolvedValue(true);
    mocks.getPermissions.mockResolvedValue({
      containsPermission: vi.fn(
        (permission: string) => permission === 'manage_feature_flags'
      ),
      membershipType: 'MEMBER',
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  async function authorize(
    token: string,
    options?: { cliSession?: 'active' | 'signed' },
    permission:
      | 'manage_feature_flags'
      | 'view_infrastructure' = 'manage_feature_flags'
  ) {
    const { authorizeInfrastructureAdminRequest } =
      await import('./infrastructure-admin-access');
    return authorizeInfrastructureAdminRequest(
      permission,
      true,
      new Request('https://infra.tuturuuu.com/rules', {
        headers: { authorization: `Bearer ${token}` },
      }),
      options
    );
  }
  const status = (result: Awaited<ReturnType<typeof authorize>>) =>
    result.ok ? 200 : result.response.status;

  it('admits the operator of a ttr session with the permission', async () => {
    const { access } = createCliAppSession({ userId });
    const result = await authorize(access.token, { cliSession: 'signed' });

    expect(result.ok && result.user.id).toBe(userId);
    expect(mocks.isRequiredMfaAppSessionAllowed).toHaveBeenCalledWith(
      expect.objectContaining({ sub: userId })
    );
    expect(mocks.getSatelliteAppSessionUser).not.toHaveBeenCalled();
  });

  it('refuses it on routes that do not ask for it', async () => {
    const { access } = createCliAppSession({ userId });
    expect(status(await authorize(access.token))).toBe(401);
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  });

  it('refuses a refresh, expired, altered or foreign token', async () => {
    const session = createCliAppSession({ userId });
    const expired = createCliAppSession(
      { userId },
      { now: new Date('2020-01-01T00:00:00Z') }
    );
    for (const token of [
      session.refresh.token,
      expired.access.token,
      `${session.access.token}x`,
      'not-a-token',
    ]) {
      expect(status(await authorize(token, { cliSession: 'signed' }))).toBe(
        401
      );
    }
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  });

  it('refuses a session without the required second step', async () => {
    mocks.isRequiredMfaAppSessionAllowed.mockResolvedValue(false);
    const { access } = createCliAppSession({ userId });
    const result = await authorize(access.token, { cliSession: 'signed' });

    expect(status(result)).toBe(403);
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  });

  it('fails closed when the account cannot be read', async () => {
    mocks.isRequiredMfaAppSessionAllowed.mockRejectedValue(new Error('down'));
    const { access } = createCliAppSession({ userId });
    expect(
      status(await authorize(access.token, { cliSession: 'signed' }))
    ).toBe(503);
  });

  it('refuses a guest and a member without the permission', async () => {
    const { access } = createCliAppSession({ userId });
    expect(
      status(
        await authorize(
          access.token,
          { cliSession: 'signed' },
          'view_infrastructure'
        )
      )
    ).toBe(403);
    mocks.getPermissions.mockResolvedValue({
      containsPermission: () => true,
      membershipType: 'GUEST',
    });
    expect(
      status(await authorize(access.token, { cliSession: 'signed' }))
    ).toBe(403);
  });

  describe('for a write', () => {
    const cliSessionId = '22222222-2222-4222-8222-222222222222';
    const rpc = vi.fn();
    const schema = vi.fn(() => ({ rpc }));
    const write = (session: { cliSessionId?: string } = { cliSessionId }) =>
      authorize(createCliAppSession({ userId, ...session }).access.token, {
        cliSession: 'active',
      });

    beforeEach(() => {
      schema.mockReturnValue({ rpc });
      mocks.createAdminClient.mockResolvedValue({ auth: { getUser }, schema });
    });

    it('admits a session the registry still holds for this account', async () => {
      rpc.mockResolvedValue({ data: { status: 'ok' }, error: null });

      expect(status(await write())).toBe(200);
      expect(schema).toHaveBeenCalledWith('private');
      expect(rpc).toHaveBeenCalledExactlyOnceWith('cli_session_list', {
        p_actor_session_id: cliSessionId,
        p_user_id: userId,
      });
    });

    // The routine answers the same for a missing, revoked, expired or foreign
    // session; apps/database/supabase/tests/cli-remote-sessions.sql covers it.
    it('refuses a session that is missing, ended or of another account', async () => {
      rpc.mockResolvedValue({
        data: { status: 'actor_inactive' },
        error: null,
      });

      expect(status(await write())).toBe(401);
      expect(mocks.getPermissions).not.toHaveBeenCalled();
    });

    it('refuses a token that names no session', async () => {
      expect(status(await write({}))).toBe(401);
      expect(rpc).not.toHaveBeenCalled();
      expect(mocks.getPermissions).not.toHaveBeenCalled();
    });

    it.each([
      ['an error', { data: null, error: { message: 'down' } }],
      ['no answer', { data: null, error: null }],
      ['an unknown answer', { data: { status: 'other' }, error: null }],
    ])('refuses when the registry returns %s', async (_name, answer) => {
      rpc.mockResolvedValue(answer);

      expect(status(await write())).toBe(503);
      expect(mocks.getPermissions).not.toHaveBeenCalled();
    });

    it('refuses when the registry cannot be reached', async () => {
      rpc.mockRejectedValue(new Error('down'));
      expect(status(await write())).toBe(503);
    });
  });
});
