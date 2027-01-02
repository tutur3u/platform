import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  appSessionToken: vi.fn(),
  getPermissions: vi.fn(),
  resolveUser: vi.fn(),
  verifyCli: vi.fn(),
}));

vi.mock('@tuturuuu/auth/app-session', () => ({
  createAppSessionUser: (claims: { sub: string }) => ({ id: claims.sub }),
  getAppSessionTokenFromRequest: mocks.appSessionToken,
}));
vi.mock('@tuturuuu/auth/cli-session', () => ({
  verifyCliAccessToken: mocks.verifyCli,
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.resolveUser,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));

import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { authorizeDevboxRootMember } from './authorization';

const request = () => new Request('https://app.test/api/v1/devboxes/runs');

function grant(membershipType: 'GUEST' | 'MEMBER', permissions: string[]) {
  mocks.getPermissions.mockResolvedValue({
    membershipType,
    withoutPermission: (permission: string) =>
      !permissions.includes(permission),
  });
}

async function statusOf() {
  const result = await authorizeDevboxRootMember(request());
  return result.ok ? 200 : result.response.status;
}

describe.each(['CLI session', 'browser session'])(
  'runner access by %s',
  (kind) => {
    beforeEach(() => {
      vi.clearAllMocks();
      const cli = kind === 'CLI session';
      mocks.appSessionToken.mockReturnValue(cli ? 'synthetic' : null);
      mocks.verifyCli.mockReturnValue({ ok: true, claims: { sub: 'user-1' } });
      mocks.resolveUser.mockResolvedValue({ user: { id: 'user-1' } });
    });

    it.each(['manage_workspace_secrets', 'manage_workspace_roles'])(
      'accepts a root member with %s',
      async (permission) => {
        grant('MEMBER', [permission]);
        expect(await statusOf()).toBe(200);
        expect(mocks.getPermissions).toHaveBeenCalledWith(
          expect.objectContaining({ wsId: ROOT_WORKSPACE_ID })
        );
      }
    );

    it('requires a management permission besides membership', async () => {
      grant('MEMBER', ['view_infrastructure']);
      const result = await authorizeDevboxRootMember(request());
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.response.status).toBe(403);
      const { message } = await result.response.json();
      expect(message).toContain('manage_workspace_secrets');
      expect(message).toContain('manage_workspace_roles');
    });

    it('requires full membership besides the permission', async () => {
      grant('GUEST', ['manage_workspace_secrets', 'manage_workspace_roles']);
      expect(await statusOf()).toBe(403);
    });

    it('requires resolved permissions', async () => {
      mocks.getPermissions.mockResolvedValue(null);
      expect(await statusOf()).toBe(403);
    });
  }
);

it('requires a session', async () => {
  mocks.appSessionToken.mockReturnValue(null);
  mocks.resolveUser.mockResolvedValue({ user: null });
  expect(await statusOf()).toBe(401);
  expect(mocks.getPermissions).not.toHaveBeenCalled();
});
