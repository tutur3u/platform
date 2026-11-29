import { describe, expect, it, vi } from 'vitest';
import { mocks, params, WORKSPACE_ID } from '../route-test-fixtures';
import { GET } from './route';

const auth = vi.hoisted(() => ({ claims: vi.fn(), resolve: vi.fn() }));
vi.mock('@tuturuuu/auth/app-session', () => ({
  getAppSessionClaimsFromRequest: auth.claims,
}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: auth.resolve }));

const read = () =>
  GET(
    new Request(
      'https://example.test/api/v1/workspaces/acme/documents/context'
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
