import { beforeEach, describe, expect, it, vi } from 'vitest';
import { scopeWikiDisplayNames } from '@/lib/wiki/name-scope';
import {
  context,
  request,
  wikiFixtureMocks,
  wsId,
} from './_wiki-route-test-fixtures';
import { POST as importPages } from './spaces/[space]/import/route';
import { GET as getSpace } from './spaces/[space]/route';

const cli = vi.hoisted(() => ({
  verify: vi.fn(),
  suspension: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock('@/lib/api-auth-app-session', () => ({
  verifyConfiguredAppSessionRequest: cli.verify,
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  isUserCurrentlySuspended: cli.suspension,
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: cli.rateLimit }));

const mocks = wikiFixtureMocks();
const { loadWikiDisplayNames } = await import('@/lib/wiki/spaces');
const cliToken = `ttr_app_${'a'.repeat(20)}.${'b'.repeat(20)}.${'c'.repeat(43)}`;

function cliRequest(path: string, init?: { method?: string; body?: unknown }) {
  const req = request(path, { auth: false, ...init });
  req.headers.set('Authorization', `Bearer ${cliToken}`);
  return req;
}

beforeEach(() => {
  cli.verify.mockResolvedValue({
    ok: true,
    claims: {
      sub: 'cli-actor',
      email: 'cli@example.test',
      iat: 1_800_000_000,
      origin_app: 'cli',
      target_app: 'platform',
      scopes: ['internal-app:session', 'cli:access'],
    },
  });
  cli.suspension.mockResolvedValue(false);
  cli.rateLimit.mockResolvedValue({ allowed: true, headers: {} });
});

describe('Wiki API with a CLI app session', () => {
  it('verifies only the bearer, for the CLI target and cli:access scope, then checks membership for its user', async () => {
    const req = cliRequest('spaces/guide');
    req.headers.set('Cookie', 'tuturuuu_app_session=satellite-token');
    const res = await getSpace(req, context());
    expect(res.status).toBe(200);
    const [verified, options, params] = cli.verify.mock.calls[0] ?? [];
    expect(verified.headers.get('authorization')).toBe(`Bearer ${cliToken}`);
    expect(verified.headers.get('cookie')).toBeNull();
    expect(options).toEqual({
      targetApp: 'platform',
      requiredScope: 'cli:access',
    });
    expect(params).toMatchObject({ wsId });
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.getMembership).toHaveBeenCalledWith(
      expect.objectContaining({ wsId, userId: 'cli-actor' })
    );
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      wsId,
      user: { id: 'cli-actor', email: 'cli@example.test' },
    });
  });

  it('keeps a browser Supabase session when only an app-session cookie is present', async () => {
    const req = request('spaces/guide');
    req.headers.set('Cookie', 'tuturuuu_app_session=satellite-token');
    const res = await getSpace(req, context());
    expect(res.status).toBe(200);
    expect(cli.verify).not.toHaveBeenCalled();
    expect(mocks.createClient).toHaveBeenCalled();
  });

  it('returns 401 without querying the Wiki store when the bearer fails verification', async () => {
    cli.verify.mockResolvedValue({
      ok: false,
      response: Response.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    const res = await getSpace(cliRequest('spaces/guide'), context());
    expect(res.status).toBe(401);
    expect(mocks.transport).not.toHaveBeenCalled();
    expect(mocks.getMembership).not.toHaveBeenCalled();
  });

  it('refuses a suspended CLI user before any Wiki read', async () => {
    cli.suspension.mockResolvedValue(true);
    const res = await getSpace(cliRequest('spaces/guide'), context());
    expect(res.status).toBe(403);
    expect(mocks.transport).not.toHaveBeenCalled();
  });

  it('refuses the request when the suspension lookup fails', async () => {
    cli.suspension.mockRejectedValue(new Error('unavailable'));
    const res = await getSpace(cliRequest('spaces/guide'), context());
    expect(res.status).toBe(500);
    expect(mocks.transport).not.toHaveBeenCalled();
  });

  it('rate-limits CLI writes per user and leaves reads unthrottled', async () => {
    const read = await getSpace(cliRequest('spaces/guide'), context());
    expect(read.status).toBe(200);
    expect(cli.rateLimit).not.toHaveBeenCalled();
    const readCalls = mocks.transport.mock.calls.length;
    cli.rateLimit.mockResolvedValue(
      Response.json({ error: 'Too many requests' }, { status: 429 })
    );
    const res = await importPages(
      cliRequest('spaces/guide/import', {
        method: 'POST',
        body: { dry_run: true, pages: [] },
      }),
      context()
    );
    expect(res.status).toBe(429);
    expect(cli.rateLimit.mock.calls[0]?.[0]).toBe('wiki:cli:mutate:cli-actor');
    expect(mocks.transport).toHaveBeenCalledTimes(readCalls);
  });

  it('hides spaces from a verified CLI user who is not a member', async () => {
    mocks.getMembership.mockResolvedValue({
      ok: false,
      error: 'membership_missing',
    });
    const res = await getSpace(cliRequest('spaces/guide'), context());
    expect(res.status).toBe(404);
  });
});

describe('Wiki display names on an admin-backed client', () => {
  function fakeClient(members: string[]) {
    const tables: string[] = [];
    const client = {
      tables,
      from(table: string) {
        tables.push(table);
        const rows =
          table === 'workspace_members'
            ? members.map((user_id) => ({ user_id }))
            : null;
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: async (_column: string, ids: string[]) => ({
            data:
              rows ??
              ids.map((user_id) => ({ user_id, full_name: `Name ${user_id}` })),
            error: null,
          }),
        };
        return chain;
      },
    };
    return client;
  }

  it('returns names only for members of the route workspace', async () => {
    const client = fakeClient(['member']);
    scopeWikiDisplayNames(client, {
      wsId,
      actorId: 'member',
      actorIsMember: true,
    });
    const names = await loadWikiDisplayNames(client as never, [
      'member',
      'outsider',
    ]);
    expect([...names.keys()]).toEqual(['member']);
    expect(client.tables).toEqual([
      'workspace_members',
      'user_private_details',
    ]);
  });

  it('returns only the caller own name to a caller outside the workspace', async () => {
    const client = fakeClient(['member', 'outsider']);
    scopeWikiDisplayNames(client, {
      wsId,
      actorId: 'outsider',
      actorIsMember: false,
    });
    const names = await loadWikiDisplayNames(client as never, [
      'member',
      'outsider',
    ]);
    expect([...names.keys()]).toEqual(['outsider']);
    expect(client.tables).toEqual(['user_private_details']);
  });

  it('reads names directly through an RLS-scoped session client', async () => {
    const client = fakeClient([]);
    const names = await loadWikiDisplayNames(client as never, ['a', 'b']);
    expect([...names.keys()]).toEqual(['a', 'b']);
    expect(client.tables).toEqual(['user_private_details']);
  });
});
