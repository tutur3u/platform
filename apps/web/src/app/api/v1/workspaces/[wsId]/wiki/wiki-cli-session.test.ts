import {
  APP_LOGOUT_COOKIE_NAME,
  APP_SESSION_COOKIE_NAME,
  createAppSessionToken,
  WEB_APP_SESSION_COOKIE_NAME,
} from '@tuturuuu/auth/app-session';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient as createSupabase } from '@supabase/supabase-js';
import { scopeWikiDisplayNames } from '@/lib/wiki/name-scope';
import {
  context,
  created,
  page,
  request,
  setWikiFixture,
  supabaseAuthCookie,
  wikiFixtureMocks,
  wsId,
} from './_wiki-route-test-fixtures';
import { POST as importPages } from './spaces/[space]/import/route';
import { GET as getComments } from './spaces/[space]/page/comments/route';
import { GET as getSpace } from './spaces/[space]/route';

const cli = vi.hoisted(() => ({
  verify: vi.fn(),
  rateLimit: vi.fn(),
  resolveWikiSession: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: cli.resolveWikiSession,
}));
vi.mock('@/lib/api-auth-app-session', () => ({
  verifyConfiguredAppSessionRequest: cli.verify,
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
  mocks.isCurrentlySuspended.mockResolvedValue(false);
  cli.rateLimit.mockResolvedValue({ allowed: true, headers: {} });
});

afterEach(() => vi.unstubAllEnvs());

function wikiToken() {
  const secret = 'wiki-app-session-test-signing-fixture';
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', secret);
  const { token } = createAppSessionToken(
    { targetApp: 'wiki', userId: 'wiki-actor' },
    { secret }
  );
  return token;
}

function wikiCookie() {
  return `${APP_SESSION_COOKIE_NAME}=${wikiToken()}`;
}

function wikiBearer(req: Request) {
  req.headers.set('Authorization', `Bearer ${wikiToken()}`);
  return req;
}

function allowWikiActor(supabase = {}) {
  cli.resolveWikiSession.mockResolvedValue({
    ok: true,
    user: { id: 'wiki-actor', email: null },
    supabase,
  });
}

describe('Wiki API with a CLI app session', () => {
  it('verifies only the bearer, for the CLI target and cli:access scope, then checks membership for its user', async () => {
    const req = cliRequest('spaces/guide');
    req.headers.set('Cookie', wikiCookie());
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
    expect(cli.resolveWikiSession).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.getMembership).toHaveBeenCalledWith(
      expect.objectContaining({ wsId, userId: 'cli-actor' })
    );
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      wsId,
      user: { id: 'cli-actor', email: 'cli@example.test' },
    });
  });

  it.each([APP_SESSION_COOKIE_NAME, WEB_APP_SESSION_COOKIE_NAME])(
    'uses a verified Wiki app cookie from %s when no app bearer is supplied',
    async (cookieName) => {
      const req = request('spaces/guide', { auth: false });
      req.headers.set('Cookie', `${cookieName}=${wikiToken()}`);
      allowWikiActor();

      expect((await getSpace(req, context())).status).toBe(200);
      expect(cli.resolveWikiSession).toHaveBeenCalledWith(req, {
        allowAppSessionAuth: { targetApp: 'wiki' },
      });
      expect(cli.verify).not.toHaveBeenCalled();
      expect(mocks.getMembership).toHaveBeenCalledWith(
        expect.objectContaining({ wsId, userId: 'wiki-actor' })
      );
    }
  );

  it.each(['valid', 'invalid'])(
    'prefers a supported Supabase cookie to a %s app-session cookie',
    async (appCookie) => {
      vi.stubEnv(
        'NEXT_PUBLIC_SUPABASE_URL',
        'https://wiki-fixture.supabase.co'
      );
      const req = new Request('https://tuturuuu.com/api/wiki/spaces/guide', {
        headers: {
          Cookie: [
            `${supabaseAuthCookie}=session`,
            appCookie === 'valid'
              ? wikiCookie()
              : `${APP_SESSION_COOKIE_NAME}=stale`,
            `${WEB_APP_SESSION_COOKIE_NAME}=${appCookie === 'valid' ? wikiToken() : 'stale'}`,
          ].join('; '),
        },
      });
      allowWikiActor();

      expect((await getSpace(req, context())).status).toBe(200);
      expect(cli.resolveWikiSession).not.toHaveBeenCalled();
      expect(cli.verify).not.toHaveBeenCalled();
      expect(mocks.getMembership).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'actor' })
      );
      expect(mocks.createClient).toHaveBeenCalledTimes(2);
      for (const [input] of mocks.createClient.mock.calls) {
        expect(input.headers.get('cookie')).toBe(
          `${supabaseAuthCookie}=session`
        );
      }
    }
  );

  it('prefers an explicit Supabase bearer to a valid app cookie', async () => {
    const req = request('spaces/guide', { auth: false });
    req.headers.set('Authorization', 'Bearer eyJ.supabase.fixture');
    req.headers.set('Cookie', wikiCookie());
    allowWikiActor();

    expect((await getSpace(req, context())).status).toBe(200);
    expect(cli.resolveWikiSession).not.toHaveBeenCalled();
    expect(mocks.getMembership).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'actor' })
    );
    for (const [input] of mocks.createClient.mock.calls) {
      expect(input.headers.get('cookie')).toBeNull();
      expect(input.headers.get('authorization')).toBe(
        'Bearer eyJ.supabase.fixture'
      );
    }
  });

  it.each([false, true])(
    'enforces Wiki bearer precedence with logout fence %s',
    async (fenced) => {
      vi.stubEnv(
        'NEXT_PUBLIC_SUPABASE_URL',
        'https://wiki-fixture.supabase.co'
      );
      const req = wikiBearer(
        new Request('https://tuturuuu.com/api/wiki/spaces/guide', {
          headers: {
            Cookie: [
              `${supabaseAuthCookie}=session`,
              wikiCookie(),
              ...(fenced ? [`${APP_LOGOUT_COOKIE_NAME}=1`] : []),
            ].join('; '),
          },
        })
      );
      allowWikiActor();
      cli.verify.mockResolvedValue({ ok: false });

      expect((await getSpace(req, context())).status).toBe(fenced ? 401 : 200);
      expect(mocks.createClient).not.toHaveBeenCalled();
      if (fenced) {
        expect(cli.resolveWikiSession).not.toHaveBeenCalled();
        expect(mocks.getMembership).not.toHaveBeenCalled();
      } else {
        expect(cli.verify).not.toHaveBeenCalled();
        const [input, options] = cli.resolveWikiSession.mock.calls[0] ?? [];
        expect(options).toEqual({ allowAppSessionAuth: { targetApp: 'wiki' } });
        expect(input.headers.get('cookie')).toBeNull();
        expect(input.headers.get('authorization')).toBe(
          req.headers.get('authorization')
        );
        expect(mocks.getMembership).toHaveBeenCalledWith(
          expect.objectContaining({ userId: 'wiki-actor' })
        );
      }
    }
  );

  it('fails closed when a Wiki app actor suspension lookup fails', async () => {
    allowWikiActor();
    mocks.isCurrentlySuspended.mockRejectedValue(new Error('unavailable'));

    expect(
      (await getSpace(wikiBearer(request('spaces/guide')), context())).status
    ).toBe(500);
    expect(mocks.isCurrentlySuspended).toHaveBeenCalledWith('wiki-actor');
    expect(mocks.checkSuspension).not.toHaveBeenCalled();
    expect(mocks.getMembership).not.toHaveBeenCalled();
    expect(mocks.transport).not.toHaveBeenCalled();
  });

  it('rate-limits Wiki app writes per user and leaves GET and HEAD unthrottled', async () => {
    allowWikiActor();
    for (const method of ['GET', 'HEAD']) {
      const read = wikiBearer(request('spaces/guide', { method }));
      expect((await getSpace(read, context())).status).toBe(200);
    }
    expect(cli.rateLimit).not.toHaveBeenCalled();
    const readCalls = mocks.transport.mock.calls.length;
    cli.rateLimit.mockResolvedValue(new Response(null, { status: 429 }));
    const write = wikiBearer(
      request('spaces/guide/import', {
        method: 'POST',
        body: { dry_run: true, pages: [] },
      })
    );

    expect((await importPages(write, context())).status).toBe(429);
    expect(cli.rateLimit).toHaveBeenCalledWith('wiki:app:mutate:wiki-actor', {
      windowMs: 60_000,
      maxRequests: 120,
    });
    expect(mocks.transport).toHaveBeenCalledTimes(readCalls);
  });

  it('returns 401 without querying the Wiki store when the bearer fails verification', async () => {
    cli.verify.mockResolvedValue({
      ok: false,
      response: Response.json({ error: 'Unauthorized' }, { status: 401 }),
    });
    const req = cliRequest('spaces/guide');
    req.headers.set('Cookie', wikiCookie());
    const res = await getSpace(req, context());
    expect(res.status).toBe(401);
    expect(cli.resolveWikiSession).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.transport).not.toHaveBeenCalled();
    expect(mocks.getMembership).not.toHaveBeenCalled();
  });

  it('refuses a suspended CLI user before any Wiki read', async () => {
    mocks.isCurrentlySuspended.mockResolvedValue(true);
    const res = await getSpace(cliRequest('spaces/guide'), context());
    expect(res.status).toBe(403);
    expect(mocks.transport).not.toHaveBeenCalled();
  });

  it('refuses the request when the suspension lookup fails', async () => {
    mocks.isCurrentlySuspended.mockRejectedValue(new Error('unavailable'));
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

describe('Wiki display names through the comments route', () => {
  it.each(['cli', 'wiki'] as const)(
    'shows a non-member %s actor only their own name',
    async (kind) => {
      const actorId = `${kind}-actor`;
      mocks.getMembership.mockResolvedValue({
        ok: false,
        error: 'membership_missing',
      });
      setWikiFixture({ roles: [{ space_id: page.space_id, role: 'viewer' }] });
      const defaultTransport = mocks.transport.getMockImplementation()!;
      mocks.transport.mockImplementation(async (raw, init) => {
        const url = new URL(String(raw));
        if (url.pathname.endsWith('/wiki_page_comments')) {
          return Response.json(
            [actorId, 'workspace-member'].map((author_id, index) => ({
              author_id,
              id: String(index),
              body_md: 'A comment',
              created_at: created,
              updated_at: created,
              resolved_at: null,
            }))
          );
        }
        if (url.pathname.endsWith('/user_private_details')) {
          return Response.json(
            [actorId, 'workspace-member']
              .filter((id) => url.searchParams.get('user_id')?.includes(id))
              .map((user_id) => ({ user_id, full_name: `Name ${user_id}` }))
          );
        }
        return defaultTransport(raw, init);
      });
      if (kind === 'wiki') {
        allowWikiActor(
          createSupabase('https://wiki-db.example', 'service-fixture', {
            auth: { persistSession: false, autoRefreshToken: false },
            global: { fetch: mocks.transport },
          })
        );
      }
      const path = 'spaces/guide/page/comments?path=overview';
      const req = kind === 'cli' ? cliRequest(path) : wikiBearer(request(path));
      const res = await getComments(req, context());
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        comments: [
          { author: { name: `Name ${actorId}`, is_self: true } },
          { author: { name: null, is_self: false } },
        ],
      });
    }
  );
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
