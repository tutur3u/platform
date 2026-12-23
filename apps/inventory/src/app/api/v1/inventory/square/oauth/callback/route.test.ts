import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  complete: vi.fn(),
  workspace: vi.fn(),
}));

vi.mock('@tuturuuu/inventory-core/commerce/auth', () => ({
  authorizeInventoryWorkspace: mocks.authorize,
}));
vi.mock('@tuturuuu/inventory-core/commerce/square', () => ({
  completeInventorySquareOAuthCallback: mocks.complete,
  getInventorySquareOAuthWorkspaceId: mocks.workspace,
}));

import { GET } from './route';

const origin = 'https://inventory.example.test';
const call = () =>
  GET(
    new Request(
      `${origin}/api/v1/inventory/square/oauth/callback?code=code&state=state`
    )
  );

function signIn(permissions: string[]) {
  mocks.authorize.mockResolvedValue({
    ok: true,
    value: {
      permissions: {
        containsPermission: (id: string) => permissions.includes(id),
      },
      userId: 'starter',
      wsId: 'workspace',
    },
  });
}

describe('Square OAuth callback route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.workspace.mockResolvedValue('workspace');
    mocks.complete.mockResolvedValue({ returnTo: '/', wsId: 'workspace' });
    signIn(['manage_inventory_setup']);
  });

  it('passes the signed-in person and the checked workspace on', async () => {
    const response = await call();
    expect(mocks.authorize).toHaveBeenCalledWith(
      expect.any(Request),
      'workspace'
    );
    expect(mocks.complete).toHaveBeenCalledExactlyOnceWith({
      code: 'code',
      origin,
      state: 'state',
      userId: 'starter',
      wsId: 'workspace',
    });
    expect(response.headers.get('location')).toBe(
      `${origin}/?square=connected`
    );
  });

  it.each([
    ['an unknown or used state', () => mocks.workspace.mockResolvedValue(null)],
    [
      'a signed-out person or someone outside the workspace',
      () =>
        mocks.authorize.mockResolvedValue({
          ok: false,
          response: new Response(null, { status: 403 }),
        }),
    ],
    ['a member who cannot manage setup', () => signIn(['view_inventory'])],
  ])('refuses %s', async (_name, arrange) => {
    arrange();
    const response = await call();
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(response.headers.get('location')).toBe(
      `${origin}/?square=oauth_error`
    );
  });
});
