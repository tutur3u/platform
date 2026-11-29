import {
  CLI_APP_ACCESS_SCOPE,
  CLI_APP_TARGET_APP,
} from '@tuturuuu/auth/cli-session';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  eq: vi.fn(),
  in: vi.fn(),
  order: vi.fn(),
  permissions: vi.fn(),
  reveal: vi.fn(),
  rpc: vi.fn(),
  session: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: mocks.session }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ from: mocks.from, rpc: mocks.rpc }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/utils/workspace-secrets/runtime', () => ({
  revealWorkspaceCredential: mocks.reveal,
}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: async () => {},
}));

import { GET } from './route';

const workspaceId = '03a00000-0000-4000-8000-000000000001';
const user = { id: 'verified-user' };
const params = { params: Promise.resolve({ workspaceId }) };
const request = new Request(
  `https://app.test/api/v1/admin/workspace-storage/${workspaceId}`,
  { headers: { Authorization: 'Bearer fixture-app-session' } }
);
const allReady = {
  DRIVE_STORAGE_PROVIDER: true,
  DRIVE_R2_BUCKET: true,
  DRIVE_R2_ENDPOINT: true,
  DRIVE_R2_ACCESS_KEY_ID: true,
  DRIVE_R2_SECRET_ACCESS_KEY: true,
};

function rows(provider: string | null) {
  return [
    { name: 'DRIVE_STORAGE_PROVIDER', value: provider },
    { name: 'DRIVE_R2_BUCKET', value: 'fixture-bucket' },
    { name: 'DRIVE_R2_ENDPOINT', value: 'https://fixture.test' },
  ];
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ ok: true, isCliAppSession: true, user });
  mocks.permissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      permission === 'manage_workspace_secrets',
  });
  mocks.from.mockReturnValue({ select: () => ({ eq: mocks.eq }) });
  mocks.eq.mockReturnValue({ in: mocks.in });
  mocks.in.mockReturnValue({ order: mocks.order });
  mocks.order.mockResolvedValue({ data: rows(' R2 '), error: null });
  mocks.reveal.mockResolvedValue('fixture-credential');
  mocks.rpc.mockResolvedValue({ data: 104857600, error: null });
});

it('returns only provider, rollout readiness and workspace quota metadata to the verified root CLI', async () => {
  const response = await GET(request, params);
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  await expect(response.json()).resolves.toEqual({
    data: {
      activeProvider: 'r2',
      configuredProvider: 'r2',
      activeProviderMisconfigured: false,
      r2Ready: true,
      readiness: allReady,
      quotaBytes: 104857600,
    },
  });
  expect(mocks.session).toHaveBeenCalledWith(request, {
    allowAppSessionAuth: [
      { targetApp: CLI_APP_TARGET_APP, requiredScope: CLI_APP_ACCESS_SCOPE },
    ],
  });
  expect(mocks.permissions).toHaveBeenCalledWith({
    user,
    request,
    wsId: ROOT_WORKSPACE_ID,
  });
  expect(mocks.eq).toHaveBeenCalledWith('ws_id', workspaceId);
  expect(mocks.in).toHaveBeenCalledWith(
    'name',
    expect.arrayContaining(Object.keys(allReady))
  );
  expect(mocks.rpc).toHaveBeenCalledWith('get_workspace_storage_limit', {
    p_ws_id: workspaceId,
  });
});

it('reports the effective fallback when selected R2 credentials are incomplete', async () => {
  mocks.reveal.mockImplementation(async ({ name }) =>
    name === 'DRIVE_R2_SECRET_ACCESS_KEY' ? null : 'fixture-access-key'
  );
  const response = await GET(request, params);
  await expect(response.json()).resolves.toEqual({
    data: {
      activeProvider: 'supabase',
      configuredProvider: 'r2',
      activeProviderMisconfigured: true,
      r2Ready: false,
      readiness: { ...allReady, DRIVE_R2_SECRET_ACCESS_KEY: false },
      quotaBytes: 104857600,
    },
  });
});

it.each([null, 'unexpected-fixture-value'])(
  'reports an unset or invalid provider without echoing raw values',
  async (provider) => {
    mocks.order.mockResolvedValue({ data: rows(provider), error: null });
    const response = await GET(request, params);
    await expect(response.json()).resolves.toEqual({
      data: {
        activeProvider: 'supabase',
        configuredProvider: null,
        activeProviderMisconfigured: Boolean(provider),
        r2Ready: true,
        readiness: { ...allReady, DRIVE_STORAGE_PROVIDER: Boolean(provider) },
        quotaBytes: 104857600,
      },
    });
  }
);

it('fails closed on credential lookup failure', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.reveal.mockRejectedValue(new Error('fixture-sensitive-error'));
  try {
    const response = await GET(request, params);
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: 'Failed to read workspace storage status',
    });
    expect(log).toHaveBeenCalledWith('Failed to read workspace storage status');
    expect(mocks.rpc).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});

it.each([401, 403])(
  'denies unauthorized callers with %s before querying storage',
  async (status) => {
    if (status === 401) {
      mocks.session.mockResolvedValue({
        ok: false,
        response: Response.json({}, { status }),
      });
    } else {
      mocks.permissions.mockResolvedValue({ containsPermission: () => false });
    }
    const response = await GET(request, params);
    expect(response.status).toBe(status);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.reveal).not.toHaveBeenCalled();
  }
);
