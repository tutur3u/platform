import { createAppCoordinationToken } from '@tuturuuu/auth/app-coordination';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { externalSessionRequest } from './external-session-http';

const actor = 'b50155ad-6b7c-4b09-b505-160d1c5ca629';
const sessionId = '68301937-3c1f-4bfb-9ee5-9e28adb47c52';
const workspaceId = '68751d04-6a40-421c-961a-00df27591fb7';

const mocks = vi.hoisted(() => ({
  readState: vi.fn(),
  revoke: vi.fn(),
  identity: vi.fn(),
  profile: vi.fn(),
  verifySecret: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: () => ({}),
}));
vi.mock('@tuturuuu/utils/required-mfa-app-session', () => ({
  isRequiredMfaProofAllowed: () => true,
}));
vi.mock('@/lib/app-coordination/external-apps', () => ({
  verifyExternalAppSecret: mocks.verifySecret,
}));
vi.mock('@/lib/external-apps/exchange-rate-limit', () => ({
  admitExternalAppExchange: () => null,
  paceExternalAppExchangeFailure: () => null,
}));
vi.mock('@/lib/external-apps/rate-limit-core', () => ({
  consume: () => null,
  KEY_PREFIX: 'external-app',
  keyPart: (value: string) => value,
}));
vi.mock('./external-session-state', () => ({
  readExternalSessionState: mocks.readState,
  revokeExternalOriginSession: mocks.revoke,
}));
vi.mock('./external-app-exchange-profile', () => ({
  getAuthUserIdentity: mocks.identity,
  getExchangeUserProfile: mocks.profile,
}));

function request(
  operation: 'introspect' | 'revoke' | 'userinfo',
  options: { appId?: string; scopes?: string[]; expiresInSeconds?: number } = {}
) {
  const { token } = createAppCoordinationToken({
    userId: actor,
    originSessionId: sessionId,
    targetApp: 'edufest',
    workspaceId: operation === 'userinfo' ? undefined : workspaceId,
    scopes: options.scopes ?? ['profile', 'email'],
    expiresInSeconds: options.expiresInSeconds ?? 90,
  });
  return externalSessionRequest(
    new NextRequest('https://tuturuuu.com/session', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        appId: options.appId ?? 'edufest',
        appSecret: 'fixture',
        token,
        workspaceId,
        userId: 'ignored',
      }),
    }),
    operation
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.verifySecret.mockResolvedValue({
    ok: true,
    app: {
      allowedWorkspaceIds: [workspaceId],
      allowedScopes: ['profile', 'email'],
    },
  });
  mocks.readState.mockResolvedValue({
    ok: true,
    session: { authentication: null, role: 'GUEST', roleIds: [] },
  });
  mocks.identity.mockResolvedValue({ email: 'owner@example.test' });
  mocks.profile.mockResolvedValue({ displayName: 'Owner', avatarUrl: null });
});

describe('external session endpoints', () => {
  it('refuses invalid app credentials before reading user state', async () => {
    mocks.verifySecret.mockResolvedValue({ ok: false });
    expect((await request('introspect')).status).toBe(401);
    expect(mocks.readState).not.toHaveBeenCalled();
  });

  it('returns only inactive for another app, expired token or revoked login', async () => {
    expect(
      await (await request('introspect', { appId: 'other' })).json()
    ).toEqual({ active: false });
    expect(
      await (await request('introspect', { expiresInSeconds: -1 })).json()
    ).toEqual({ active: false });
    expect(mocks.readState).not.toHaveBeenCalled();
    mocks.readState.mockResolvedValue({ ok: true, session: null });
    expect(await (await request('introspect')).json()).toEqual({
      active: false,
    });
    expect((await request('userinfo')).status).toBe(401);
  });

  it('uses current membership and role IDs, with a bounded freshness deadline', async () => {
    const before = Date.now();
    const response = await request('introspect');
    const result = await response.json();
    expect(result).toMatchObject({
      active: true,
      role: 'GUEST',
      roleIds: [],
      workspaceId,
    });
    expect(Date.parse(result.expiresAt)).toBeLessThanOrEqual(before + 61_000);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(mocks.readState).toHaveBeenCalledWith(
      expect.anything(),
      actor,
      sessionId,
      workspaceId
    );
  });

  it('revokes the originating session and treats an already deleted session as success', async () => {
    mocks.revoke.mockImplementation(async () => {
      mocks.readState.mockResolvedValue({ ok: true, session: null });
      return false;
    });
    expect(await (await request('revoke')).json()).toEqual({ revoked: true });
    expect(mocks.revoke).toHaveBeenCalledWith(
      expect.anything(),
      actor,
      sessionId
    );
    expect(await (await request('introspect')).json()).toEqual({
      active: false,
    });
  });

  it('requires both profile scopes and returns only the bearer subject', async () => {
    expect((await request('userinfo', { scopes: ['profile'] })).status).toBe(
      403
    );
    expect((await request('userinfo', { appId: 'other' })).status).toBe(401);
    expect(mocks.identity).not.toHaveBeenCalled();

    const response = await request('userinfo');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      userId: actor,
      displayName: 'Owner',
      avatarUrl: null,
      email: 'owner@example.test',
      emailVerified: true,
      authentication: null,
    });
    expect(mocks.identity).toHaveBeenCalledWith(
      expect.objectContaining({ userId: actor })
    );
  });
});
