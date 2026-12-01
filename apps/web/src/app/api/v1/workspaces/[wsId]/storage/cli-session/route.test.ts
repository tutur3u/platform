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
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimitRedis: mocks.rateLimit,
}));

import { POST } from './route';

const secret = 'cli-drive-issuance-test-secret';
const wsA = '00000000-0000-4000-8000-000000000001';
const wsB = '00000000-0000-4000-8000-000000000002';
const actor = { id: 'operator-1', email: 'operator@example.test' };

function cliBearer(user = actor) {
  return createCliAppSession(
    {
      cliSessionId: '0d6e1c4a-0000-4000-8000-000000000001',
      email: user.email,
      userId: user.id,
    },
    { secret }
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
  it('issues a short-lived workspace- and operation-scoped drive token and writes an audit record without logging the token', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const response = await issue({
      bearer: cliBearer().access.token,
      body: { operations: ['upload'], ttlSeconds: 600 },
      workspace: 'internal',
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');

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
        op: 'issue_session',
        outcome: 'allowed',
        targetApp: 'drive',
        wsId: wsA,
      })
    );
    const loggedText = JSON.stringify(info.mock.calls);
    expect(loggedText).not.toContain(json.token);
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
        op: 'issue_session',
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

  it('enforces suspension and fail-closed rate limiting', async () => {
    const bearer = cliBearer().access.token;
    mocks.suspended.mockResolvedValueOnce(true);
    expect((await issue({ bearer })).status).toBe(403);

    mocks.rateLimit
      .mockResolvedValueOnce({
        allowed: false,
        reset: Math.floor(Date.now() / 1000) + 15,
      })
      .mockResolvedValueOnce({ allowed: false, unavailable: true });
    expect((await issue({ bearer })).status).toBe(429);
    expect((await issue({ bearer })).status).toBe(503);
  });
});
