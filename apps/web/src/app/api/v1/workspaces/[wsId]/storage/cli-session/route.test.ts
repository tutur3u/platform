import {
  APP_LOGOUT_COOKIE_NAME,
  APP_SESSION_COOKIE_NAME,
  createAppSessionToken,
  verifyAppSessionToken,
} from '@tuturuuu/auth/app-session';
import {
  CLI_DRIVE_SESSION_MAX_TTL_SECONDS,
  createCliAppSession,
  verifyCliDriveSessionToken,
} from '@tuturuuu/auth/cli-session';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cliSessionList: vi.fn(),
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  rateLimit: vi.fn(),
  suspended: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  isUserCurrentlySuspended: mocks.suspended,
}));
vi.mock('@/lib/cli-sessions/store', () => ({
  supabaseCliSessionStore: {
    list: mocks.cliSessionList,
  },
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimitRedis: mocks.rateLimit,
}));

import { POST } from './route';

const secret = 'cli-drive-issuance-test-secret';
const wsA = '00000000-0000-4000-8000-000000000001';
const wsB = '00000000-0000-4000-8000-000000000002';
const actor = { id: 'operator-1', email: 'operator@example.test' };
const activeCliSessionId = '0d6e1c4a-0000-4000-8000-000000000001';

function cliBearer(
  user = actor,
  options: {
    accessExpiresInSeconds?: number;
    cliSessionId?: string | undefined;
    now?: Date;
  } = {}
) {
  return createCliAppSession(
    {
      accessExpiresInSeconds: options.accessExpiresInSeconds,
      cliSessionId:
        'cliSessionId' in options ? options.cliSessionId : activeCliSessionId,
      email: user.email,
      userId: user.id,
    },
    { now: options.now, secret }
  );
}

function issue({
  bearer,
  body = { operations: ['upload'] },
  cookie,
  workspace = wsA,
}: {
  bearer?: string;
  body?: unknown;
  cookie?: string;
  workspace?: string;
} = {}) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (bearer) headers.set('Authorization', `Bearer ${bearer}`);
  if (cookie) headers.set('Cookie', cookie);
  return POST(
    new Request(
      `https://web.example.test/api/v1/workspaces/${workspace}/storage/cli-session`,
      {
        body: typeof body === 'string' ? body : JSON.stringify(body),
        headers,
        method: 'POST',
      }
    ),
    { params: Promise.resolve({ wsId: workspace }) }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', secret);
  vi.stubEnv('STORAGE_ACCESS_AUDIT_ENABLED', 'false');
  mocks.cliSessionList.mockResolvedValue({ sessions: [], status: 'ok' });
  mocks.createAdminClient.mockResolvedValue({ auth: {} });
  mocks.normalizeWorkspaceId.mockImplementation(async (id: string) =>
    id === 'internal' ? wsA : id
  );
  mocks.getPermissions.mockResolvedValue({
    withoutPermission: (permission: string) => permission !== 'manage_drive',
  });
  mocks.suspended.mockResolvedValue(false);
  mocks.rateLimit.mockResolvedValue({ allowed: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('POST /api/v1/workspaces/[wsId]/storage/cli-session', () => {
  it('issues a short-lived workspace- and operation-scoped drive token and writes a session_issue audit without logging the token', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const response = await issue({
      bearer: cliBearer().access.token,
      body: { operations: ['upload'], ttlSeconds: 600 },
      workspace: 'internal',
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.cliSessionList).toHaveBeenCalledWith({
      actorSessionId: activeCliSessionId,
      userId: actor.id,
    });

    const json = await response.json();
    expect(json).toMatchObject({
      expiresInSeconds: 600,
      operations: ['upload'],
      scopes: ['drive:storage:upload'],
      targetApp: 'drive',
      tokenType: 'bearer',
      workspaceId: wsA,
    });
    expect(typeof json.token).toBe('string');

    // Never valid as a general satellite app session.
    expect(
      verifyAppSessionToken(json.token, { secret, targetApp: 'drive' }).ok
    ).toBe(false);

    // Valid for upload in wsA, refused for list or wsB.
    expect(
      verifyCliDriveSessionToken(json.token, {
        requiredOperation: 'upload',
        secret,
        workspaceId: wsA,
      }).ok
    ).toBe(true);
    expect(
      verifyCliDriveSessionToken(json.token, {
        requiredOperation: 'list',
        secret,
        workspaceId: wsA,
      })
    ).toMatchObject({ ok: false, status: 403 });
    expect(
      verifyCliDriveSessionToken(json.token, {
        requiredOperation: 'upload',
        secret,
        workspaceId: wsB,
      })
    ).toMatchObject({ ok: false, status: 403 });

    expect(info).toHaveBeenCalledWith(
      '[audit] drive.cli',
      expect.objectContaining({
        actorId: actor.id,
        op: 'session_issue',
        outcome: 'allowed',
        targetApp: 'drive',
        wsId: wsA,
      })
    );
    const loggedText = JSON.stringify(info.mock.calls);
    expect(loggedText).not.toContain(json.token);
  });

  it('refuses revoked or unregistered CLI sessions with 401 and fails closed on store outages', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});

    // Unregistered CLI bearer (no cli_session_id) -> 401
    const unregistered = cliBearer(actor, { cliSessionId: undefined });
    expect((await issue({ bearer: unregistered.access.token })).status).toBe(
      401
    );
    expect(mocks.cliSessionList).not.toHaveBeenCalled();

    // Revoked / missing row in private.cli_sessions -> 401
    mocks.cliSessionList.mockResolvedValueOnce({ status: 'actor_inactive' });
    expect((await issue({ bearer: cliBearer().access.token })).status).toBe(
      401
    );
    expect(info).toHaveBeenCalledWith(
      '[audit] drive.cli',
      expect.objectContaining({
        actorId: actor.id,
        cliSessionId: activeCliSessionId,
        op: 'session_issue',
        outcome: 'denied',
        targetApp: 'drive',
      })
    );

    // Registry lookup failure -> 503 fail-closed
    mocks.cliSessionList.mockRejectedValueOnce(new Error('db unavailable'));
    expect((await issue({ bearer: cliBearer().access.token })).status).toBe(
      503
    );
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  });

  it('clamps the issued drive token exp to the parent CLI access token exp', async () => {
    const parent = cliBearer(actor, { accessExpiresInSeconds: 90 });
    const response = await issue({
      bearer: parent.access.token,
      body: { operations: ['upload'], ttlSeconds: 600 },
      workspace: wsA,
    });

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.expiresInSeconds).toBeLessThanOrEqual(90);
    expect(json.expiresInSeconds).toBeGreaterThan(0);

    const verified = verifyCliDriveSessionToken(json.token, {
      requiredOperation: 'upload',
      secret,
      workspaceId: wsA,
    });
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.claims.exp).toBeLessThanOrEqual(parent.access.claims.exp);
    }
  });

  it('refuses unauthenticated, non-CLI, refresh, cookie-only, and logout-fenced callers with 401', async () => {
    const cli = cliBearer();
    const driveToken = createAppSessionToken(
      { targetApp: 'drive', userId: actor.id },
      { secret }
    ).token;

    for (const opts of [
      {},
      { bearer: 'ttr_app_invalid' },
      { bearer: cli.refresh.token },
      { bearer: driveToken },
      { cookie: `${APP_SESSION_COOKIE_NAME}=${cli.access.token}` },
      {
        bearer: cli.access.token,
        cookie: `${APP_LOGOUT_COOKIE_NAME}=1`,
      },
    ]) {
      expect((await issue(opts)).status).toBe(401);
    }
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  });

  it('returns 403 when the operator is not a workspace member or lacks manage_drive', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    mocks.getPermissions.mockResolvedValueOnce(null).mockResolvedValueOnce({
      withoutPermission: () => true,
    });

    expect((await issue({ bearer: cliBearer().access.token })).status).toBe(
      403
    );
    expect((await issue({ bearer: cliBearer().access.token })).status).toBe(
      403
    );
    expect(info).toHaveBeenCalledWith(
      '[audit] drive.cli',
      expect.objectContaining({
        actorId: actor.id,
        op: 'session_issue',
        outcome: 'denied',
        targetApp: 'drive',
        wsId: wsA,
      })
    );
  });

  it('returns 403 when body workspaceId does not match the route workspace', async () => {
    const response = await issue({
      bearer: cliBearer().access.token,
      body: { operations: ['list'], workspaceId: wsB },
      workspace: wsA,
    });
    expect(response.status).toBe(403);
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  });

  it('rejects TTL above 15 minutes, invalid operations, and unknown fields with 400', async () => {
    const bearer = cliBearer().access.token;
    for (const body of [
      {
        operations: ['upload'],
        ttlSeconds: CLI_DRIVE_SESSION_MAX_TTL_SECONDS + 1,
      },
      { operations: ['upload'], ttlSeconds: 0 },
      { operations: [] },
      { operations: ['delete'] },
      { operations: ['upload'], extra: true },
      '{not-json',
    ]) {
      expect((await issue({ bearer, body })).status).toBe(400);
    }
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  });

  it('enforces suspension and fail-closed rate limiting before querying the CLI session registry', async () => {
    const bearer = cliBearer().access.token;
    mocks.suspended.mockResolvedValueOnce(true);
    expect((await issue({ bearer })).status).toBe(403);
    expect(mocks.cliSessionList).not.toHaveBeenCalled();

    mocks.rateLimit
      .mockResolvedValueOnce({
        allowed: false,
        reset: Math.floor(Date.now() / 1000) + 15,
      })
      .mockResolvedValueOnce({ allowed: false, unavailable: true });
    expect((await issue({ bearer })).status).toBe(429);
    expect((await issue({ bearer })).status).toBe(503);
    expect(mocks.cliSessionList).not.toHaveBeenCalled();
  });

  it('maps a parent CLI session expiring mid-request to 401 with a denied audit', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.useFakeTimers();
    const startMs = Date.parse('2026-12-01T12:00:00.000Z');
    vi.setSystemTime(startMs);
    const parent = cliBearer(actor, {
      accessExpiresInSeconds: 2,
      now: new Date(startMs),
    });
    mocks.getPermissions.mockImplementationOnce(async () => {
      vi.setSystemTime(startMs + 5_000);
      return {
        withoutPermission: (permission: string) =>
          permission !== 'manage_drive',
      };
    });
    try {
      const response = await issue({
        bearer: parent.access.token,
        body: { operations: ['upload'] },
        workspace: wsA,
      });
      expect(response.status).toBe(401);
      expect(info).toHaveBeenCalledWith(
        '[audit] drive.cli',
        expect.objectContaining({
          actorId: actor.id,
          cliSessionId: activeCliSessionId,
          op: 'session_issue',
          outcome: 'denied',
          wsId: wsA,
        })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps unexpected issuance errors out of the response and logs', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bearer = cliBearer().access.token;
    mocks.getPermissions.mockRejectedValueOnce(new Error(bearer));

    const response = await issue({ bearer });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ message: 'Internal server error' });
    expect(error.mock.calls).toEqual([['CLI Drive session issuance failed']]);
  });
});
