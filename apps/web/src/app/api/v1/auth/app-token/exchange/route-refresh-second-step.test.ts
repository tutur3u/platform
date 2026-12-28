import './route-test-support';
import { createAppCoordinationToken } from '@tuturuuu/auth/app-coordination';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';
import {
  createAdminClientMock,
  createExchangeRequest,
  mockRegisteredApp,
  mocks,
  registerExchangeTestSetup,
  victimUserId,
  workspaceId,
} from './route-test-support';

const now = () => Math.floor(Date.now() / 1000);
const proof = (more = {}) => ({
  factorId: 'factor',
  sessionId: 'session',
  verifiedAt: now() - 3600,
  ...more,
});

function account(...statuses: string[]) {
  const admin = createAdminClientMock();
  admin.auth.admin.getUserById.mockResolvedValue({
    data: {
      user: {
        app_metadata: {},
        email: 'victim@example.com',
        email_confirmed_at: '2026-06-01T00:00:00.000Z',
        factors: statuses.map((status) => ({ factor_type: 'totp', status })),
        id: victimUserId,
      },
    },
    error: null,
  });
  mocks.createAdminClient.mockResolvedValue(admin);
  return admin.auth.admin.getUserById;
}
function renewalRequest(mfa?: ReturnType<typeof proof>) {
  const { token: refreshToken } = createAppCoordinationToken(
    {
      expiresInSeconds: 86_400,
      mfa,
      originApp: 'web',
      scopes: ['app-token:refresh'],
      targetApp: 'workspace-app',
      userId: victimUserId,
      workspaceId,
    },
    { secret: 'test-secret' }
  );
  return () =>
    POST(
      createExchangeRequest({
        appId: 'workspace-app',
        appSecret: 'ttr_app_secret_test',
        refreshToken,
        requestedScopes: ['workspace:session'],
        workspaceId,
      })
    );
}

function renew(mfa?: ReturnType<typeof proof>) {
  return renewalRequest(mfa)();
}

describe('renewing an app token on an account with an authenticator app', () => {
  registerExchangeTestSetup();
  beforeEach(() => {
    mockRegisteredApp([], 'workspace-app', [workspaceId]);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('asks for the second step when the token records none', async () => {
    account('verified');
    const response = await renew();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
  });

  it('renews a token that records it', async () => {
    const lookup = account('verified');
    expect((await renew(proof())).status).toBe(200);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('asks again once a phone approval has ended', async () => {
    account('verified');
    expect((await renew(proof({ expiresAt: now() }))).status).toBe(403);
  });

  it('changes nothing with a half-added authenticator', async () => {
    account('unverified');
    expect((await renew()).status).toBe(200);
  });

  it('asks at the first renewal after a handoff that carried no step', async () => {
    // The handoff itself is judged by the enforced policy only.
    account('verified');
    const exchanged = await POST(
      createExchangeRequest({
        appId: 'workspace-app',
        appSecret: 'ttr_app_secret_test',
        requestedScopes: ['workspace:session'],
        token: 'handoff-token',
        workspaceId,
      })
    );
    expect(exchanged.status).toBe(200);
    const { refreshToken } = await exchanged.json();
    expect(refreshToken).toEqual(expect.any(String));
    const response = await POST(
      createExchangeRequest({
        appId: 'workspace-app',
        appSecret: 'ttr_app_secret_test',
        refreshToken,
        requestedScopes: ['workspace:session'],
        workspaceId,
      })
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
  });

  it('is unavailable, and records no use, when the account cannot be read', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const lookup = account('verified').mockRejectedValueOnce(
        new Error('offline')
      );
      const retry = renewalRequest(proof());
      const response = await retry();
      expect(response.status).toBe(503);
      expect(mocks.redisSet).not.toHaveBeenCalled();
      vi.setSystemTime(Date.now() + 3600_000);
      expect((await retry()).status).toBe(200);
      expect(lookup).toHaveBeenCalledTimes(2);
      expect(mocks.redisSet).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
