import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  actor: '852d7fa5-0770-4ca5-a227-faea84274610',
  permissions: vi.fn(),
  verify: vi.fn(),
  appMfa: vi.fn(),
  getUser: vi.fn(),
  call: vi.fn(),
  createAdminClient: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (request: NextRequest, context: unknown) => unknown) =>
    (request: NextRequest) =>
      handler(request, {
        user: { id: mocks.actor },
        appSessionToken: request.headers.has('authorization')
          ? 'fixture'
          : undefined,
        supabase: { auth: { getUser: mocks.getUser } },
      }),
}));
vi.mock('@/lib/api-auth-app-session', () => ({
  verifyConfiguredAppSessionRequest: mocks.verify,
  isCliAppSessionClaims: (claims: { origin_app: string }) =>
    claims.origin_app === 'cli',
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/utils/required-mfa-app-session', () => ({
  isRequiredMfaAppSessionAllowed: mocks.appMfa,
}));
vi.mock('@tuturuuu/ai/credits/gateway-catalog-database', () => ({
  callGatewayCatalogRpc: mocks.call,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

import { POST } from './route';

const endpoint = 'https://tuturuuu.com/api/v1/admin/ai-model-catalog';
function browser(origin: string) {
  return new NextRequest(endpoint, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      cookie: 'sb-test-auth-token=fake',
    },
    body: JSON.stringify({ action: 'enable', id: 'google/test' }),
  });
}
function cli(payload: Record<string, unknown>) {
  return new NextRequest(endpoint, {
    method: 'POST',
    headers: {
      authorization: 'Bearer fixture',
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
}
const command = {
  action: 'set-default',
  id: 'google/test',
  tier: 'PRO',
  dryRun: true,
};

describe('model catalog admin route', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.permissions.mockResolvedValue({
      membershipType: 'MEMBER',
      containsPermission: () => true,
    });
    mocks.verify.mockResolvedValue({
      ok: true,
      token: 'fixture',
      claims: { origin_app: 'cli', sub: mocks.actor },
    });
    mocks.appMfa.mockResolvedValue(true);
    mocks.getUser.mockResolvedValue({
      data: { user: { id: mocks.actor, app_metadata: {} } },
      error: null,
    });
    mocks.call.mockResolvedValue({ dryRun: true });
  });

  it('blocks cross-origin cookie mutations even outside the proxy CSRF mode', async () => {
    expect((await POST(browser('https://other.tuturuuu.com'))).status).toBe(
      403
    );
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it('admits same-origin browser mutations with the root permission', async () => {
    expect((await POST(browser('https://tuturuuu.com'))).status).toBe(200);
    expect(mocks.getUser).toHaveBeenCalledOnce();
  });

  it('refuses a banned provider cookie session through account assurance', async () => {
    mocks.getUser.mockResolvedValueOnce({
      data: {
        user: {
          id: mocks.actor,
          app_metadata: {},
          banned_until: new Date(Date.now() + 60_000).toISOString(),
        },
      },
      error: null,
    });
    expect((await POST(browser('https://tuturuuu.com'))).status).toBe(403);
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it.each(['GUEST', 'MEMBER'])(
    'checks both membership and the root role permission (%s)',
    async (type) => {
      mocks.permissions.mockResolvedValue({
        membershipType: type,
        containsPermission: () => type === 'GUEST',
      });
      expect((await POST(cli(command))).status).toBe(403);
      expect(mocks.call).not.toHaveBeenCalled();
    }
  );

  it('rejects an app token without verified CLI scope or current MFA authority', async () => {
    mocks.verify.mockResolvedValueOnce({
      ok: true,
      token: 'fixture',
      claims: { origin_app: 'meet', sub: mocks.actor },
    });
    expect((await POST(cli(command))).status).toBe(401);
    mocks.appMfa.mockResolvedValueOnce(false);
    expect((await POST(cli(command))).status).toBe(403);
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it('takes the actor from the session and sends a preview to one RPC', async () => {
    expect((await POST(cli({ ...command, actorId: 'spoofed' }))).status).toBe(
      400
    );
    expect((await POST(cli(command))).status).toBe(200);
    expect(mocks.call).toHaveBeenCalledExactlyOnceWith(
      undefined,
      'ai_model_catalog_mutate',
      {
        p_actor: mocks.actor,
        p_action: 'set-default',
        p_id: 'google/test',
        p_tier: 'PRO',
        p_dry_run: true,
      }
    );
  });
});
