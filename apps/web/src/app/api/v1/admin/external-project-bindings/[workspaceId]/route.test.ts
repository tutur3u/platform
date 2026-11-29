import {
  CLI_APP_ACCESS_SCOPE,
  CLI_APP_TARGET_APP,
} from '@tuturuuu/auth/cli-session';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  adminRpc: vi.fn(),
  browserRpc: vi.fn(),
  permissions: vi.fn(),
  resolveBinding: vi.fn(),
  session: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: mocks.session }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ rpc: mocks.adminRpc }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
}));
vi.mock('@/lib/external-projects/access', async () => ({
  ...(await import('@/lib/external-projects/root-access')),
  resolveWorkspaceExternalProjectBinding: mocks.resolveBinding,
}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: async () => {},
}));

import { GET, PATCH } from './route';

const workspaceId = 'ws-1';
const user = { id: 'verified-user' };
const binding = { canonical_id: 'junly-main', enabled: true };
const params = { params: Promise.resolve({ workspaceId }) };
const url = 'https://app.test/api/v1/admin/external-project-bindings/ws-1';

function patch(canonicalId: string | null, cli = false) {
  return new Request(url, {
    body: JSON.stringify({ canonicalId, actorId: 'untrusted-body-actor' }),
    headers: cli ? { Authorization: 'Bearer fixture-app-session' } : {},
    method: 'PATCH',
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({
    ok: true,
    supabase: { rpc: mocks.browserRpc },
    user,
  });
  mocks.permissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      permission === 'manage_external_projects',
  });
  mocks.resolveBinding.mockResolvedValue(binding);
  mocks.adminRpc.mockResolvedValue({ error: null });
  mocks.browserRpc.mockResolvedValue({ error: null });
});

it('reads the current binding for a root admin', async () => {
  const response = await GET(new Request(url), params);
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual(binding);
});

it.each(['junly-main', null])(
  'keeps the browser session RPC for canonicalId %s',
  async (canonicalId) => {
    const response = await PATCH(patch(canonicalId), params);
    expect(response.status).toBe(200);
    expect(mocks.browserRpc).toHaveBeenCalledWith(
      'set_workspace_external_project_binding',
      {
        p_destination_ws_id: workspaceId,
        p_next_canonical_id: canonicalId ?? undefined,
      }
    );
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  }
);

it.each(['junly-main', null])(
  'binds or unbinds through the verified CLI actor for canonicalId %s',
  async (canonicalId) => {
    mocks.session.mockResolvedValue({
      ok: true,
      isCliAppSession: true,
      supabase: { rpc: mocks.browserRpc },
      user,
    });
    const request = patch(canonicalId, true);
    const response = await PATCH(request, params);
    expect(response.status).toBe(200);
    expect(mocks.session).toHaveBeenCalledWith(request, {
      allowAppSessionAuth: [
        { targetApp: 'cms' },
        { targetApp: CLI_APP_TARGET_APP, requiredScope: CLI_APP_ACCESS_SCOPE },
      ],
    });
    expect(mocks.permissions).toHaveBeenCalledWith({
      wsId: ROOT_WORKSPACE_ID,
      user,
      request,
    });
    expect(mocks.adminRpc).toHaveBeenCalledWith(
      'set_workspace_external_project_binding_as_actor',
      {
        p_destination_ws_id: workspaceId,
        p_next_canonical_id: canonicalId ?? undefined,
        p_actor_id: user.id,
      }
    );
    expect(mocks.browserRpc).not.toHaveBeenCalled();
  }
);

it.each([false, true])(
  'rejects unverified credentials (bearer: %s)',
  async (cli) => {
    mocks.session.mockResolvedValue({
      ok: false,
      response: Response.json({}, { status: 401 }),
    });
    expect((await PATCH(patch('junly-main', cli), params)).status).toBe(401);
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.browserRpc).not.toHaveBeenCalled();
  }
);

it('rejects a verified CLI user without the root permission', async () => {
  mocks.session.mockResolvedValue({ ok: true, isCliAppSession: true, user });
  mocks.permissions.mockResolvedValue({ containsPermission: () => false });
  expect((await PATCH(patch('junly-main', true), params)).status).toBe(403);
  expect(mocks.adminRpc).not.toHaveBeenCalled();
  expect(mocks.browserRpc).not.toHaveBeenCalled();
});
