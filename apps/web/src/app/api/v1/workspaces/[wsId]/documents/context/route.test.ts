import {
  APP_COOKIE,
  SUPABASE_BEARER,
  SUPABASE_COOKIE,
} from '@/lib/app-session-actor.test-fixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks, params, WORKSPACE_ID } from '../route-test-fixtures';
import { POST } from '../route';
import { GET } from './route';

const auth = vi.hoisted(() => ({
  claims: vi.fn(),
  resolve: vi.fn(),
  limit: vi.fn(),
}));
vi.mock('@tuturuuu/auth/app-session', async (original) => ({
  ...(await original<typeof import('@tuturuuu/auth/app-session')>()),
  getAppSessionClaimsFromRequest: auth.claims,
}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: auth.resolve }));

vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: auth.limit }));

beforeEach(() => {
  vi.stubEnv(
    'NEXT_PUBLIC_SUPABASE_URL',
    'https://satellite-fixture.supabase.co'
  );
  auth.claims.mockReset();
  auth.resolve.mockReset();
  auth.limit.mockReset().mockResolvedValue({ allowed: true });
});

afterEach(() => vi.unstubAllEnvs());

const read = (headers?: HeadersInit) =>
  GET(
    new Request(
      'https://tuturuuu.com/api/v1/workspaces/acme/documents/context',
      { headers }
    ),
    params
  );

describe('Docs workspace context', () => {
  it.each(['member', 'permission', 'user'] as const)(
    'denies a caller without %s before reading the flag',
    async (gate) => {
      mocks[gate] = false;
      expect((await read()).status).toBe(gate === 'user' ? 401 : 403);
    }
  );

  it('denies a suspended caller before resolving the workspace', async () => {
    mocks.suspended = true;
    const response = await read();
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      message: 'Account suspended',
    });
    expect(mocks.normalizeWorkspaceId).not.toHaveBeenCalled();
  });

  it('returns the resolved workspace and hierarchy flag', async () => {
    mocks.enabled = true;
    const response = await read();
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual({
      ws_id: WORKSPACE_ID,
      hierarchy: true,
    });
  });

  it.each(['cookie', 'bearer'] as const)(
    'resolves the Supabase %s to actor A instead of the Docs cookie actor B',
    async (transport) => {
      auth.claims.mockReturnValue({ sub: 'actor-b' });
      auth.resolve.mockResolvedValue({
        ok: true,
        user: { id: 'actor-b' },
        supabase: {},
      });
      const headers =
        transport === 'cookie'
          ? new Headers({ cookie: `${SUPABASE_COOKIE}; ${APP_COOKIE}` })
          : new Headers({ cookie: APP_COOKIE, authorization: SUPABASE_BEARER });
      expect((await read(headers)).status).toBe(200);
      expect(auth.resolve).not.toHaveBeenCalled();
      expect(mocks.verifyMembership).toHaveBeenCalledWith(
        expect.objectContaining({ wsId: WORKSPACE_ID, userId: 'actor' })
      );
      const permissionRequest = mocks.permissions.mock.calls[0]?.[0].request;
      expect(permissionRequest.headers.get('cookie')).toBe(
        transport === 'cookie' ? SUPABASE_COOKIE : null
      );
    }
  );

  it('fails closed before workspace or document reads if app suspension cannot be checked', async () => {
    auth.claims.mockReturnValue({ sub: 'docs-actor' });
    auth.resolve.mockResolvedValue({
      ok: true,
      user: { id: 'docs-actor' },
      supabase: {},
    });
    mocks.currentSuspension.mockRejectedValueOnce(new Error('lookup failed'));
    expect((await read({ cookie: APP_COOKIE })).status).toBe(500);
    expect(mocks.currentSuspension).toHaveBeenCalledWith('docs-actor');
    expect(mocks.normalizeWorkspaceId).not.toHaveBeenCalled();
    expect(mocks.verifyMembership).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('returns 429 for a rate-limited Docs app mutation before data access', async () => {
    auth.claims.mockReturnValue({ sub: 'docs-actor' });
    auth.resolve.mockResolvedValue({
      ok: true,
      user: { id: 'docs-actor' },
      supabase: {},
    });
    auth.limit.mockResolvedValue(new Response(null, { status: 429 }));
    const response = await POST(
      new Request('https://tuturuuu.com/api/v1/workspaces/acme/documents', {
        method: 'POST',
        headers: { cookie: APP_COOKIE },
      }),
      params
    );
    expect(response.status).toBe(429);
    expect(auth.limit).toHaveBeenCalledWith('docs:app:mutate:docs-actor', {
      windowMs: 60_000,
      maxRequests: 120,
    });
    expect(mocks.normalizeWorkspaceId).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('admits the verified Docs app actor through its own session', async () => {
    const user = { id: 'docs-actor' };
    auth.claims.mockReturnValueOnce({ sub: user.id });
    auth.resolve.mockResolvedValueOnce({ ok: true, user, supabase: {} });
    expect((await read()).status).toBe(200);
    expect(auth.claims).toHaveBeenCalledWith(expect.any(Request), {
      targetApp: 'docs-app',
    });
    expect(auth.resolve).toHaveBeenCalledWith(expect.any(Request), {
      allowAppSessionAuth: { targetApp: 'docs-app' },
    });
  });

  it('rejects a Docs app session that fails verification', async () => {
    auth.claims.mockReturnValueOnce({ sub: 'docs-actor' });
    auth.resolve.mockResolvedValueOnce({ ok: false });
    expect((await read()).status).toBe(401);
    expect(mocks.normalizeWorkspaceId).not.toHaveBeenCalled();
  });
});
