import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getPaymentMethods } from '../payment-methods/route';
import { GET as getWallets } from './route';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
  getSatelliteAppSessionUser: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(),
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

const WS = '11111111-1111-4111-8111-111111111111';
const wallets = [{ balance: 900, id: 'wallet-1', ws_id: WS }];
const range = vi.fn(async () => ({ count: 1, data: wallets, error: null }));
const eq = vi.fn(() => ({ range }));

function grant(permissions: Record<string, string[]>) {
  mocks.getPermissions.mockImplementation(async ({ wsId }) => ({
    containsPermission: (permission: string) =>
      permissions[wsId]?.includes(permission) ?? false,
    membershipType: 'MEMBER',
    wsId,
  }));
}

describe.each([
  ['wallets', getWallets],
  ['payment-methods', getPaymentMethods],
])('GET infrastructure/%s', (path, GET) => {
  const read = () =>
    GET(
      new Request(
        `http://localhost/api/v1/infrastructure/${path}?ws_id=${WS}`
      )
    );

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSatelliteAppSessionUser.mockResolvedValue({ id: 'user-1' });
    mocks.createAdminClient.mockResolvedValue({
      schema: () => ({ from: () => ({ select: () => ({ eq }) }) }),
    });
  });

  it('refuses a workspace member who is not platform staff', async () => {
    grant({ [WS]: ['view_transactions', 'manage_finance', 'admin'] });

    const response = await read();

    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain('900');
    expect(eq).not.toHaveBeenCalled();
  });

  it('gives platform staff the wallets of the workspace', async () => {
    grant({ [ROOT_WORKSPACE_ID]: ['view_infrastructure'] });

    const response = await read();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ count: 1, data: wallets });
    expect(eq).toHaveBeenCalledWith('ws_id', WS);
  });
});
