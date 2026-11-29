import {
  APP_COOKIE,
  SUPABASE_BEARER,
  SUPABASE_COOKIE,
} from '@/lib/app-session-actor.test-fixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  actor,
  call,
  context,
  currentSuspension,
  getFlag,
  getPermissions,
  id,
  item,
  member,
  rows,
  user,
  verifyMembership,
  viewer,
  wsId,
} from '../items/_office-route-test-fixtures';
import { GET as getItem } from '../items/[id]/route';
import { GET as listItems, POST as createItem } from '../items/route';
import { GET } from './route';

const { claims, session, rateLimit } = vi.hoisted(() => ({
  claims: vi.fn(),
  session: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock('@tuturuuu/auth/app-session', async (original) => ({
  ...(await original<typeof import('@tuturuuu/auth/app-session')>()),
  getAppSessionClaimsFromRequest: claims,
}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: session }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: rateLimit }));

function contextCall(kind: string, headers?: HeadersInit) {
  return new Request(
    `https://tuturuuu.com/api/v1/workspaces/${wsId}/office/context?kind=${kind}`,
    { headers }
  );
}

/** Simulates a verified app session token issued for one target app. */
function appSession(targetApp: 'slides' | 'sheets', ok = true) {
  claims.mockImplementation((_request, options: { targetApp: string }) =>
    options.targetApp === targetApp ? { sub: actor } : null
  );
  const supabase = {};
  session.mockResolvedValue(
    ok
      ? { ok: true, supabase, user: { id: actor } }
      : { ok: false, response: new Response(null, { status: 401 }) }
  );
  return supabase;
}

beforeEach(() => {
  vi.stubEnv(
    'NEXT_PUBLIC_SUPABASE_URL',
    'https://satellite-fixture.supabase.co'
  );
  claims.mockReturnValue(null);
});

afterEach(() => vi.unstubAllEnvs());

describe('Office editor app admission', () => {
  it('admits a member while the kind flag is on', async () => {
    member(true, true);
    const response = await GET(contextCall('slides'), context());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ws_id: wsId,
      kind: 'slides',
      can_create: true,
    });
    expect(getFlag).toHaveBeenCalledWith(wsId, 'ENABLE_SLIDES');
  });

  it('hides the workspace from a non-member before reading the flag', async () => {
    const response = await GET(contextCall('sheet'), context());
    expect(response.status).toBe(404);
    expect(getFlag).not.toHaveBeenCalled();
  });

  it('renders 404 when the kind flag is off', async () => {
    member(true);
    getFlag.mockResolvedValue(false);
    const response = await GET(contextCall('sheet'), context());
    expect(response.status).toBe(404);
    expect(getFlag).toHaveBeenCalledWith(wsId, 'ENABLE_SHEETS');
  });

  it.each(['doc', 'folder', '', 'SLIDES'])(
    'refuses the non-editor kind %j',
    async (kind) => {
      member(true, true);
      expect((await GET(contextCall(kind), context())).status).toBe(404);
    }
  );

  it('requires a signed-in actor', async () => {
    user.mockResolvedValue({ user: null, authError: null });
    expect((await GET(contextCall('slides'), context())).status).toBe(401);
  });
});

describe('Office app sessions', () => {
  it.each([
    ['slides', 'slides', 'cookie'],
    ['sheets', 'sheet', 'bearer'],
  ] as const)(
    'selects the Supabase %s caller over a %s app cookie (%s)',
    async (target, kind, transport) => {
      appSession(target);
      session.mockResolvedValue({
        ok: true,
        supabase: {},
        user: { id: 'actor-b' },
      });
      member(true, true);
      const headers =
        transport === 'cookie'
          ? new Headers({ cookie: `${SUPABASE_COOKIE}; ${APP_COOKIE}` })
          : new Headers({ cookie: APP_COOKIE, authorization: SUPABASE_BEARER });
      expect((await GET(contextCall(kind, headers), context())).status).toBe(
        200
      );
      expect(session).not.toHaveBeenCalled();
      expect(viewer).toHaveBeenCalledWith(
        expect.objectContaining({ userId: actor, principal: undefined })
      );
      const membershipRequest = viewer.mock.calls[0]?.[0].request;
      expect(membershipRequest.headers.get('cookie')).toBe(
        transport === 'cookie' ? SUPABASE_COOKIE : null
      );
    }
  );

  it.each(['slides', 'sheets'] as const)(
    'fails closed before %s membership when the suspension lookup fails',
    async (target) => {
      appSession(target);
      currentSuspension.mockRejectedValueOnce(new Error('lookup failed'));
      const response = await GET(
        contextCall(target === 'slides' ? 'slides' : 'sheet', {
          cookie: APP_COOKIE,
        }),
        context()
      );
      expect(response.status).toBe(500);
      expect(currentSuspension).toHaveBeenCalledWith(actor);
      expect(viewer).not.toHaveBeenCalled();
    }
  );

  it('resolves Slides membership using the verified app principal', async () => {
    const supabase = appSession('slides');
    const access =
      await vi.importActual<typeof import('@/lib/wiki/access')>(
        '@/lib/wiki/access'
      );
    viewer.mockImplementation(access.loadWikiWorkspaceViewer);
    verifyMembership.mockImplementation(async (input) =>
      input.supabase === supabase &&
      input.userId === actor &&
      input.wsId === wsId
        ? { ok: true }
        : { ok: false, error: 'membership_missing' }
    );
    getPermissions.mockResolvedValue({
      containsPermission: (permission: string) =>
        permission === 'manage_documents',
    });

    const response = await GET(contextCall('slides'), context());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ can_create: true });
    expect(session).toHaveBeenCalledWith(expect.any(Request), {
      allowAppSessionAuth: { targetApp: 'slides' },
    });
    expect(getPermissions).toHaveBeenCalledWith({
      wsId,
      user: { id: actor, email: null },
    });
    expect(user).not.toHaveBeenCalled();
  });

  it('rate-limits Office app mutations per actor and leaves reads unthrottled', async () => {
    appSession('sheets');
    member(true);
    expect((await GET(contextCall('sheet'), context())).status).toBe(200);
    expect(rateLimit).not.toHaveBeenCalled();
    viewer.mockClear();

    rateLimit.mockResolvedValue(new Response(null, { status: 429 }));
    const response = await createItem(
      call('POST', '', { kind: 'sheet' }),
      context()
    );
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toMatchObject({
      code: 'too_many_requests',
    });
    expect(rateLimit).toHaveBeenCalledWith(`office:app:mutate:${actor}`, {
      windowMs: 60_000,
      maxRequests: 120,
    });
    expect(viewer).not.toHaveBeenCalled();
  });

  it('rejects an app session that fails verification', async () => {
    appSession('sheets', false);
    member(true);
    expect((await GET(contextCall('sheet'), context())).status).toBe(401);
  });

  it('confines a Slides app session to slides', async () => {
    appSession('slides');
    member(true, true);
    expect((await GET(contextCall('sheet'), context())).status).toBe(404);
    expect(
      (await listItems(call('GET', '?kind=sheet'), context())).status
    ).toBe(404);
    expect((await listItems(call('GET'), context())).status).toBe(404);
    rows.set(id, { ...item, kind: 'sheet', visibility: 'workspace' });
    expect((await getItem(call('GET', `/${id}`), context())).status).toBe(404);
    rows.set(id, { ...item, kind: 'slides', visibility: 'workspace' });
    expect((await getItem(call('GET', `/${id}`), context())).status).toBe(200);
  });

  it('confines a Sheets app session to sheets', async () => {
    appSession('sheets');
    member(true, true);
    rows.set(id, { ...item, kind: 'slides', visibility: 'workspace' });
    expect((await getItem(call('GET', `/${id}`), context())).status).toBe(404);
    expect((await GET(contextCall('sheet'), context())).status).toBe(200);
  });
});
