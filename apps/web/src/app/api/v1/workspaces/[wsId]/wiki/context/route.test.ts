import { describe, expect, it, vi } from 'vitest';
import {
  context,
  request,
  rootId,
  wikiFixtureMocks,
  wsId,
} from '../_wiki-route-test-fixtures';
import { GET } from './route';

const auth = vi.hoisted(() => ({
  getClaims: vi.fn(),
  resolve: vi.fn(),
}));

vi.mock('@tuturuuu/auth/app-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/auth/app-session')>()),
  getAppSessionClaimsFromRequest: auth.getClaims,
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: auth.resolve,
}));

const mocks = wikiFixtureMocks();

describe('Wiki workspace context', () => {
  it.each(['web', 'wiki'] as const)(
    'rejects a suspended %s session before looking up membership',
    async (session) => {
      const wiki = session === 'wiki';
      const actor = wiki ? 'wiki-actor' : 'actor';
      if (wiki) {
        auth.getClaims.mockReturnValue({ sub: actor });
        auth.resolve.mockResolvedValue({
          ok: true,
          user: { id: actor },
          supabase: {},
        });
      }
      const suspension = wiki
        ? mocks.isCurrentlySuspended
        : mocks.checkSuspension;
      if (wiki) mocks.isCurrentlySuspended.mockResolvedValue(true);
      else mocks.checkSuspension.mockResolvedValue({ suspended: true });

      const denied = await GET(request('context', { auth: !wiki }), context());

      expect(denied.status).toBe(403);
      expect(denied.headers.get('cache-control')).toBe('private, no-store');
      expect(suspension).toHaveBeenCalledWith(actor);
      expect(mocks.getMembership).not.toHaveBeenCalled();
      expect(mocks.transport).not.toHaveBeenCalled();
    }
  );

  it('returns 404 to a non-member before querying any Wiki store', async () => {
    mocks.getMembership.mockResolvedValue({
      ok: false,
      error: 'membership_missing',
    });
    const denied = await GET(request('context'), context());
    expect(denied.status).toBe(404);
    expect(denied.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.transport).not.toHaveBeenCalled();
  });

  it('enforces the workspace flag even for the root context', async () => {
    mocks.featureFlag.mockResolvedValue(false);
    const denied = await GET(
      request('context', { workspace: rootId }),
      context('guide', rootId)
    );
    expect(denied.status).toBe(404);
    expect(mocks.featureFlag).toHaveBeenCalledWith(rootId, 'ENABLE_WIKI');
  });

  it('uses the verified Wiki actor for subdomain membership and permissions', async () => {
    const user = { id: 'wiki-actor', email: null };
    const supabase = {};
    auth.getClaims.mockReturnValue({ sub: user.id });
    auth.resolve.mockResolvedValue({ ok: true, user, supabase });
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (permission: string) =>
        permission === 'manage_documents',
    });
    const input = request('context', { auth: false });
    const allowed = await GET(input, context());
    expect(auth.getClaims).toHaveBeenCalledWith(input, { targetApp: 'wiki' });
    expect(auth.resolve).toHaveBeenCalledWith(input, {
      allowAppSessionAuth: { targetApp: 'wiki' },
    });
    expect(mocks.getMembership).toHaveBeenCalledWith({
      wsId,
      userId: user.id,
      supabase,
    });
    expect(mocks.getPermissions).toHaveBeenCalledWith({ wsId, user });
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(allowed.status).toBe(200);
    await expect(allowed.json()).resolves.toEqual({
      ws_id: wsId,
      can_create: true,
    });
  });
});
