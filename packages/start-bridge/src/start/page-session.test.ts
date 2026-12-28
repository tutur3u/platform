import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const LOGIN = 'sb-project-auth-token';
const mocks = vi.hoisted(() => ({
  getOutsiderWorkspaceId: vi.fn(),
  getPermissions: vi.fn(),
  getUserGroupRoles: vi.fn(),
  updateSession: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: mocks.updateSession,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: { user: { app_metadata: {}, factors: [], id } },
          error: null,
        }),
      },
      // An access token names its person first; see `login` below.
      getUser: async (token: string) => ({
        data: {
          user: { app_metadata: {}, factors: [], id: token.split('_')[0] },
        },
        error: null,
      }),
    },
  }),
  createClient: async () => ({
    auth: {
      mfa: { listFactors: async () => ({ data: { all: [], totp: [] } }) },
    },
  }),
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: async () => null,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));
vi.mock('@tuturuuu/utils/workspace-user-link', () => ({
  getOutsiderWorkspaceId: mocks.getOutsiderWorkspaceId,
  getUserGroupRoles: mocks.getUserGroupRoles,
}));

import {
  createCentralizedAuthProxy,
  refreshAppSessionForRequest,
} from '@tuturuuu/auth/proxy';
import { createFunctionProxy } from '../next/function-proxy';
import { dispatchThroughProxy, type NextProxy } from '../next/proxy-bridge';
import { resolvePageLocation } from './page-location';
import { type PageScope, resolvePageScope } from './page-scope';

const encode = (access_token: string) =>
  `base64-${Buffer.from(JSON.stringify({ access_token })).toString('base64url')}`;
const decode = (value: string): string =>
  value.startsWith('base64-')
    ? JSON.parse(Buffer.from(value.slice(7), 'base64url').toString())
        .access_token
    : '';
/**
 * A login cookie stores `<user>_<session>_<credential>_<assurance level>` as
 * its access token. The provider renews a credential named `expired`.
 */
const login = (user = 'ann', session = 's1', credential = 'c1', aal = 'aal1') =>
  `${LOGIN}=${encode([user, session, credential, aal].join('_'))}`;
/** A login whose second step was completed at `time`, in Unix seconds. */
const stepped = (credential: string, time: number) =>
  login('ann', 's1', credential, `aal2_${time}`);

const contacts: NextProxy = async (request) => {
  const session = await refreshAppSessionForRequest(request, {
    sessionMode: 'supabase-first',
    targetApp: 'contacts',
  });
  return session.ok
    ? session.response
    : NextResponse.json({ error: session.error }, { status: 401 });
};
const workspaceProxy = createCentralizedAuthProxy({
  canonicalOrigins: ['https://workspace.tuturuuu.com'],
  webAppUrl: 'https://tuturuuu.com',
});
const mounted: NextProxy = async (request) => {
  const session = await refreshAppSessionForRequest(request, {
    sessionMode: 'supabase-only',
    targetApp: 'finance',
  });
  return session.ok
    ? session.response
    : NextResponse.json({ error: session.error }, { status: 401 });
};
/** Continues every visitor without checking a session. */
const open: NextProxy = async (request) =>
  NextResponse.next({ request: { headers: new Headers(request.headers) } });

type App = { base: string; origin: string; proxy: NextProxy; target: string };
const app = {
  base: '',
  origin: 'https://contacts.tuturuuu.com',
  proxy: contacts,
  target: 'contacts',
} satisfies App;
const apps: [string, App][] = [
  ['an app on its own host', app],
  [
    'an app that forwards only the login cookie',
    {
      base: '',
      origin: 'https://workspace.tuturuuu.com',
      proxy: workspaceProxy,
      target: 'workspace',
    },
  ],
  [
    'a mounted app',
    {
      base: '/finance',
      origin: 'https://tuturuuu.com',
      proxy: mounted,
      target: 'finance',
    },
  ],
];

async function load(
  from: App,
  url: string,
  outer: NextProxy,
  cookie: string,
  workspace: string,
  headers: Record<string, string> = {}
) {
  let scope: PageScope | undefined;
  const response = await dispatchThroughProxy({
    basePath: from.base,
    request: new Request(from.origin + from.base + url, {
      headers: { cookie, ...headers },
    }),
    proxy: outer,
    dispatch: async () => {
      await resolvePageLocation(`${from.base}/${workspace}/list?tab=two`, {
        proxy: from.proxy,
      });
      scope = await resolvePageScope(workspace);
      return new Response('ok');
    },
  });
  if (!scope) throw new Error(`No page was served: ${response.status}`);
  return scope;
}

/** A full page load. */
const enter = (
  cookie: string,
  from: App = app,
  workspace = 'alpha',
  headers?: Record<string, string>
) => load(from, `/${workspace}/list`, from.proxy, cookie, workspace, headers);
/** An address change or a refresh inside the page. */
const revisit = (
  cookie: string,
  from: App = app,
  workspace = 'alpha',
  headers?: Record<string, string>
) =>
  load(
    from,
    '/_serverFn/page?payload=1',
    createFunctionProxy({
      targetApp: from.target as 'contacts',
    }) as unknown as NextProxy,
    cookie,
    workspace,
    headers
  );

const grants = (overrides: Record<string, unknown> = {}) => ({
  isWorkspaceAdmin: false,
  membershipType: 'MEMBER',
  permissions: ['view_users', 'view_user_groups'],
  wsId: 'alpha-id',
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'page-session-test');
  mocks.getPermissions.mockImplementation(async () => grants());
  mocks.getUserGroupRoles.mockImplementation(async () => ['class-1:TEACHER']);
  mocks.getOutsiderWorkspaceId.mockImplementation(async () => null);
  mocks.updateSession.mockImplementation(async (request: NextRequest) => {
    const received = decode(request.cookies.get(LOGIN)?.value ?? '');
    const value = received.replace('_expired_', '_renewed_');
    if (value !== received) request.cookies.set(LOGIN, encode(value));
    const res = NextResponse.next({ request });
    if (value !== received) res.cookies.set(LOGIN, encode(value));
    const [sub, session_id, , aal, step] = value.split('_');
    const now = Math.floor(Date.now() / 1000);
    return {
      claims: sub
        ? {
            aal,
            ...(step
              ? { amr: [{ method: 'totp', timestamp: Number(step) }] }
              : {}),
            exp: now + 600,
            iat: now,
            ...(session_id ? { session_id } : {}),
            sub,
          }
        : null,
      res,
    };
  });
});

describe.each(apps)('the page of a verified session in %s', (_, from) => {
  it('stays the same across address changes, refreshes and renewals', async () => {
    const first = await enter(login(), from);
    expect(first.access).toMatch(/^[a-f0-9]{64}$/u);
    expect(await revisit(login(), from)).toEqual(first);
    expect(await revisit(login(), from)).toEqual(first);
    // The renewal itself, and every later request with the renewed login.
    expect(await revisit(login('ann', 's1', 'expired'), from)).toEqual(first);
    expect(await enter(login('ann', 's1', 'expired'), from)).toEqual(first);
    expect(await revisit(login('ann', 's1', 'renewed'), from)).toEqual(first);
  });

  it.each([
    ['another person', login('ben')],
    ['a new sign-in of the same person', login('ann', 's2')],
    ['another access credential', `${login()}; future_auth_cookie=one`],
  ])('changes its session for %s', async (_name, cookie) => {
    const first = await enter(login(), from);
    const next = await revisit(cookie, from);
    expect(next.session).not.toBe(first.session);
    expect(next.access).not.toBe(first.access);
  });

  it.each([
    ['a removed permission', { permissions: ['view_users'] }],
    [
      'an added permission',
      { permissions: ['view_users', 'view_user_groups', 'manage_users'] },
    ],
    ['another membership type', { membershipType: 'GUEST' }],
    ['a new admin role', { isWorkspaceAdmin: true }],
  ])('changes only its access for %s', async (_name, change) => {
    const first = await enter(login(), from);
    mocks.getPermissions.mockImplementation(async () => grants(change));
    const next = await revisit(login(), from);
    expect(next.session).toBe(first.session);
    expect(next.access).not.toBe(first.access);
  });

  it('changes only its access when a second step raises the assurance', async () => {
    const first = await enter(login(), from);
    const next = await revisit(login('ann', 's1', 'c2', 'aal2'), from);
    expect(next.session).toBe(first.session);
    expect(next.access).not.toBe(first.access);
  });

  it('stays the same across renewals after a second step', async () => {
    const first = await enter(stepped('c1', 1_700_000_000), from);
    // A renewal keeps the time of the second step.
    expect(await revisit(stepped('expired', 1_700_000_000), from)).toEqual(
      first
    );
    expect(await revisit(stepped('c2', 1_700_000_000), from)).toEqual(first);
  });
});

// An app that forwards only the login cookie issues no proof of the step.
it.each(apps.filter(([, from]) => from.proxy !== workspaceProxy))(
  'changes only its access when the second step is repeated in %s',
  async (_, from) => {
    const first = await enter(stepped('c1', 1_700_000_000), from);
    const next = await revisit(stepped('c2', 1_700_000_900), from);
    expect(next.session).toBe(first.session);
    expect(next.access).not.toBe(first.access);
  }
);

describe('an address change only the page proxy verified', () => {
  const change = (from: App, headers?: Record<string, string>) =>
    load(from, '/_serverFn/page?payload=1', open, login(), 'alpha', headers);

  it.each(apps)('keeps the label of a full load in %s', async (_, from) => {
    const first = await enter(login(), from);
    expect(first.access).toBeDefined();
    expect(await change(from)).toEqual(first);
  });

  it('keeps the credential label next to an unknown Authorization', async () => {
    // The page proxy verifies the login alone, so only the request differs.
    const cookieOnly: NextProxy = async (request) => {
      request.headers.delete('authorization');
      return contacts(request);
    };
    const from = { ...app, proxy: cookieOnly };
    expect((await change(from)).access).toBeDefined();
    const scope = await change(from, { authorization: 'Bearer other' });
    expect(scope.access).toBeUndefined();
  });
});

describe('workspace rights in the page label', () => {
  it('stays the same for a person confirmed to be outside', async () => {
    mocks.getPermissions.mockImplementation(async () => null);
    mocks.getOutsiderWorkspaceId.mockImplementation(async () => 'alpha-id');
    const first = await enter(login());
    expect(first.access).toMatch(/^[a-f0-9]{64}$/u);
    expect(await revisit(login())).toEqual(first);
    expect(mocks.getOutsiderWorkspaceId).toHaveBeenLastCalledWith(
      'alpha',
      'ann'
    );
    for (const other of [
      login('ben'),
      login('ann', 's2'),
      login('ann', 's1', 'c2', 'aal2'),
    ])
      expect((await revisit(other)).access).not.toBe(first.access);
  });

  it('asks for the verified person, whatever the order of the answer', async () => {
    const first = await enter(login());
    mocks.getPermissions.mockImplementation(async () =>
      grants({ permissions: ['view_user_groups', 'view_users'] })
    );
    expect(await revisit(login())).toEqual(first);
    for (const [args] of mocks.getPermissions.mock.calls)
      expect(args).toEqual({ user: { id: 'ann' }, wsId: 'alpha' });
  });

  it.each([
    ['is refused', async () => null],
    [
      'fails',
      async () => {
        throw new Error('Database unavailable');
      },
    ],
  ])(
    'never matches when the lookup %s, but keeps the session',
    async (_, answer) => {
      const first = await enter(login());
      mocks.getPermissions.mockImplementation(answer);
      const labels = [await revisit(login()), await revisit(login())];
      for (const { session } of labels) expect(session).toBe(first.session);
      expect(new Set([first, ...labels].map(({ access }) => access)).size).toBe(
        3
      );
    }
  );

  it.each([
    ['removed from a class', []],
    ['added to a class', ['class-1:TEACHER', 'class-2:TEACHER']],
    ['given another role in a class', ['class-1:STUDENT']],
  ])('changes only its access for a person %s', async (_, roles) => {
    const first = await enter(login());
    expect(mocks.getUserGroupRoles).toHaveBeenLastCalledWith('alpha-id', 'ann');
    mocks.getUserGroupRoles.mockImplementation(async () => roles);
    const next = await revisit(login());
    expect(next.session).toBe(first.session);
    expect(next.access).not.toBe(first.access);
  });

  it('never matches when the class lookup fails', async () => {
    mocks.getUserGroupRoles.mockImplementation(async () => {
      throw new Error('Database unavailable');
    });
    const first = await enter(login());
    const next = await revisit(login());
    expect(next.session).toBe(first.session);
    expect(next.access).not.toBe(first.access);
  });

  it('separates workspaces under one session', async () => {
    const alpha = await enter(login());
    mocks.getPermissions.mockImplementation(async () =>
      grants({ wsId: 'beta-id' })
    );
    const beta = await revisit(login(), app, 'beta');
    expect(beta).toMatchObject({ session: alpha.session, workspace: 'beta' });
    expect(beta.access).not.toBe(alpha.access);
  });
});

describe('a session that cannot be named', () => {
  // The proxy issues a new token for every request, so labels made from the
  // credentials themselves differ each time.
  const expectCredentialLabel = async (
    cookie: string,
    from: App = app,
    headers?: Record<string, string>
  ) => {
    const labels = [
      await enter(cookie, from, 'alpha', headers),
      await revisit(cookie, from, 'alpha', headers),
      await revisit(cookie, from, 'alpha', headers),
    ];
    for (const { access } of labels) expect(access).toBeUndefined();
    expect(new Set(labels.map(({ session }) => session)).size).toBe(3);
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  };

  it('keeps the credential label without a session id', () =>
    expectCredentialLabel(login('ann', '')));

  it('keeps the credential label with two login cookies', () =>
    expectCredentialLabel(
      `${login()}; sb-other-auth-token=${encode('ben_s9_c9_aal1')}`
    ));

  it('keeps the credential label with a repeated login cookie', () =>
    expectCredentialLabel(`${login()}; ${login('ben', 's9')}`));

  it('keeps the credential label when the two passes name different people', async () => {
    const swapped: NextProxy = async (request) => {
      request.cookies.set(LOGIN, encode('ben_s9_c9_aal1'));
      return contacts(request);
    };
    const scope = await revisit(login(), { ...app, proxy: swapped });
    expect(scope.access).toBeUndefined();
  });

  it.each<[string, Record<string, string | null>]>([
    ['an Authorization the proxy did not issue', { authorization: 'Bearer x' }],
    ['no Authorization though the proxy issued one', { authorization: null }],
    ['a login the proxy did not check', { cookie: login('ann', 's1', 'c9') }],
  ])('keeps the credential label for a page with %s', async (_, change) => {
    const changed: NextProxy = async (request) => {
      await contacts(request);
      const headers = new Headers(request.headers);
      for (const [name, value] of Object.entries(change))
        if (value) headers.set(name, value);
        else headers.delete(name);
      return NextResponse.next({ request: { headers } });
    };
    const from = { ...app, proxy: changed };
    expect((await enter(login(), from)).access).toBeUndefined();
    expect((await revisit(login(), from)).access).toBeUndefined();
    expect(mocks.getPermissions).not.toHaveBeenCalled();
  });

  it('ignores a session named by the browser', async () => {
    const forged = {
      'x-verified-page-session': 'ann s1',
      'x-middleware-request-authorization': 'Bearer forged',
    };
    const cookie = 'verified-page-session=ann_s1';
    const from = { ...app, proxy: open };
    const scope = await enter(cookie, from, 'alpha', forged);
    expect(scope.access).toBeUndefined();
    // A login nobody verified still partitions by its own value.
    const unverified = await enter(login(), from);
    expect(unverified.access).toBeUndefined();
    expect((await enter(login('ann', 's1', 'c2'), from)).session).not.toBe(
      unverified.session
    );
  });

  it('gives a page that continues signed out the signed-out label', async () => {
    const signedOut: NextProxy = async (request) => {
      await contacts(request);
      const headers = new Headers(request.headers);
      headers.delete('authorization');
      headers.delete('cookie');
      return NextResponse.next({ request: { headers } });
    };
    const scope = await enter(login(), { ...app, proxy: signedOut });
    expect(scope).toEqual(await enter('', { ...app, proxy: open }));
    expect(scope.access).toBeUndefined();
  });
});
