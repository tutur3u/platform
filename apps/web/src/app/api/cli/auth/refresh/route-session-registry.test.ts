import {
  CLI_REMOTE_ACCESS_TTL_SECONDS,
  createCliAppSession,
  verifyCliAccessToken,
  verifyCliRefreshToken,
} from '@tuturuuu/auth/cli-session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getUpstashRestRedisClient } from '@tuturuuu/utils/upstash-rest';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkAppSessionEnd } from '@/lib/auth/app-session-end';
import { supabaseCliSessionStore } from '@/lib/cli-sessions/store';
import { POST } from './route';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

vi.mock('@tuturuuu/utils/upstash-rest', () => ({
  getUpstashRestRedisClient: vi.fn(),
}));

vi.mock('@/lib/app-coordination/session-policy', () => ({
  getCliAppSessionPolicy: vi.fn().mockResolvedValue({
    cliAccessTtlSeconds: 28_800,
    cliRefreshTtlSeconds: 7_776_000,
  }),
}));

vi.mock('@/lib/auth/app-session-end', () => ({
  checkAppSessionEnd: vi.fn(),
}));

vi.mock('@/lib/cli-sessions/store', () => ({
  supabaseCliSessionStore: { refresh: vi.fn(), register: vi.fn() },
}));

const SESSION_ID = '0d6e1c4a-0000-4000-8000-000000000001';

function refreshRequest(refreshToken: string) {
  return new NextRequest('https://tuturuuu.com/api/cli/auth/refresh', {
    body: JSON.stringify({ refreshToken }),
    headers: { 'x-cli-session-name': 'M4' },
    method: 'POST',
  });
}

describe('CLI refresh with the session registry', () => {
  let replaySet: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
    replaySet = vi.fn().mockResolvedValue('OK');
    vi.mocked(checkAppSessionEnd).mockResolvedValue('live');
    vi.mocked(getUpstashRestRedisClient).mockResolvedValue({
      get: async () => null,
      set: replaySet,
    } as never);
    vi.mocked(createAdminClient).mockResolvedValue({
      auth: {
        admin: {
          getUserById: vi.fn(async (id: string) => ({
            data: {
              user: {
                email: 'agent@example.com',
                email_confirmed_at: '2026-06-01T00:00:00.000Z',
                id,
              },
            },
            error: null,
          })),
        },
      },
    } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('refuses a revoked session after the replay fence', async () => {
    vi.mocked(supabaseCliSessionStore.refresh).mockResolvedValue({
      status: 'inactive',
    });
    const session = createCliAppSession({
      cliSessionId: SESSION_ID,
      userId: 'user-1',
    });

    const response = await POST(refreshRequest(session.refresh.token));

    expect(response.status).toBe(401);
    expect(replaySet).toHaveBeenCalledOnce();
    expect(supabaseCliSessionStore.refresh).toHaveBeenCalledWith({
      refreshTtlSeconds: 7_776_000,
      sessionId: SESSION_ID,
      userId: 'user-1',
    });
  });

  it('never reads the registry for a replayed refresh token', async () => {
    replaySet.mockResolvedValue(null);
    const session = createCliAppSession({
      cliSessionId: SESSION_ID,
      userId: 'user-1',
    });

    const response = await POST(refreshRequest(session.refresh.token));

    expect(response.status).toBe(401);
    expect(supabaseCliSessionStore.refresh).not.toHaveBeenCalled();
    expect(supabaseCliSessionStore.register).not.toHaveBeenCalled();
  });

  it.each([
    ['registered', SESSION_ID],
    ['unregistered', undefined],
  ])(
    'refuses a %s session from before the account ended its sessions',
    async (_name, cliSessionId) => {
      vi.mocked(checkAppSessionEnd).mockResolvedValue('ended');
      const session = createCliAppSession({ cliSessionId, userId: 'user-1' });

      const response = await POST(refreshRequest(session.refresh.token));

      expect(response.status).toBe(401);
      expect(checkAppSessionEnd).toHaveBeenCalledExactlyOnceWith({
        issuedAt: session.refresh.claims.iat,
        userId: 'user-1',
      });
      expect(replaySet).not.toHaveBeenCalled();
      expect(supabaseCliSessionStore.refresh).not.toHaveBeenCalled();
      expect(supabaseCliSessionStore.register).not.toHaveBeenCalled();
    }
  );

  it('dates the new session before the check, however slow the answer', async () => {
    const start = Math.floor(Date.now() / 1000);
    vi.useFakeTimers({ now: start * 1000, toFake: ['Date'] });
    try {
      const session = createCliAppSession({ userId: 'user-1' });
      vi.mocked(supabaseCliSessionStore.register).mockResolvedValue(SESSION_ID);
      vi.mocked(checkAppSessionEnd).mockImplementation(async () => {
        vi.setSystemTime((start + 300) * 1000);
        return 'live';
      });

      const response = await POST(refreshRequest(session.refresh.token));

      expect(response.status).toBe(200);
      const body = await response.json();
      const renewed = verifyCliRefreshToken(body.session.refresh_token);
      expect(renewed.ok && renewed.claims.iat).toBe(start);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the token usable while the end of the sessions cannot be read', async () => {
    vi.mocked(checkAppSessionEnd).mockResolvedValueOnce('unavailable');
    const session = createCliAppSession({
      cliSessionId: SESSION_ID,
      userId: 'user-1',
    });

    const response = await POST(refreshRequest(session.refresh.token));

    expect(response.status).toBe(503);
    expect(replaySet).not.toHaveBeenCalled();
    expect(supabaseCliSessionStore.refresh).not.toHaveBeenCalled();

    vi.mocked(supabaseCliSessionStore.refresh).mockResolvedValue({
      origin: 'interactive',
      status: 'active',
    } as never);
    const retry = await POST(refreshRequest(session.refresh.token));
    expect(retry.status).toBe(200);
    expect(replaySet).toHaveBeenCalledOnce();
  });

  it('fails closed when the registry is unavailable', async () => {
    vi.mocked(supabaseCliSessionStore.refresh).mockRejectedValue(
      new Error('down')
    );
    const session = createCliAppSession({
      cliSessionId: SESSION_ID,
      userId: 'user-1',
    });

    const response = await POST(refreshRequest(session.refresh.token));

    expect(response.status).toBe(503);
  });

  it('keeps a remote session on short access tokens', async () => {
    vi.mocked(supabaseCliSessionStore.refresh).mockResolvedValue({
      label: 'macbook1 via M4',
      origin: 'remote',
      status: 'active',
    });
    const session = createCliAppSession({
      cliSessionId: SESSION_ID,
      userId: 'user-1',
    });

    const response = await POST(refreshRequest(session.refresh.token));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.sessionId).toBe(SESSION_ID);
    expect(body.session.expires_in).toBe(CLI_REMOTE_ACCESS_TTL_SECONDS);
    const access = verifyCliAccessToken(body.session.access_token);
    expect(access.ok && access.claims.cli_session_id).toBe(SESSION_ID);
  });

  it('registers a session issued before the registry on its first refresh', async () => {
    vi.mocked(supabaseCliSessionStore.register).mockResolvedValue(SESSION_ID);
    const session = createCliAppSession({ userId: 'user-1' });

    const response = await POST(refreshRequest(session.refresh.token));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(supabaseCliSessionStore.register).toHaveBeenCalledWith({
      label: 'M4',
      refreshTtlSeconds: 7_776_000,
      userId: 'user-1',
    });
    expect(body.sessionId).toBe(SESSION_ID);
    expect(body.session.expires_in).toBe(28_800);
  });

  it('keeps an unregistered session working when registration fails', async () => {
    vi.mocked(supabaseCliSessionStore.register).mockRejectedValue(
      new Error('down')
    );
    const session = createCliAppSession({ userId: 'user-1' });

    const response = await POST(refreshRequest(session.refresh.token));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.sessionId).toBeUndefined();
    const access = verifyCliAccessToken(body.session.access_token);
    expect(access.ok && access.claims.cli_session_id).toBeUndefined();
  });
});
