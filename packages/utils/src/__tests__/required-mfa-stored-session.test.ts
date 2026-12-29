// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { guardApiProxyRequest } from '../api-proxy-guard';
import { enforceRequiredMfaRequest } from '../required-mfa-runtime';

const mocks = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: {
      getUser: mocks.getUser,
      getClaims: async () => ({ data: { claims: null }, error: null }),
    },
  }),
}));

const now = Math.floor(Date.now() / 1000);
const HOUR = 3600;

function request(
  session: Record<string, unknown> | null,
  authorization?: string
) {
  const value = Buffer.from(JSON.stringify(session)).toString('base64url');
  return new NextRequest('https://mail.tuturuuu.com/api/v1/workspaces', {
    headers: {
      'user-agent': 'vitest',
      ...(session
        ? { cookie: `sb-project-auth-token=base64-${value}` }
        : undefined),
      ...(authorization ? { authorization } : undefined),
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  mocks.getUser.mockImplementation(async (token: string) => ({
    data: { user: { id: `user of ${token}`, app_metadata: {} } },
    error: null,
  }));
});

const headers = [undefined, 'x', 'ttr_x', 'Bearer ttr_x', 'Bearer eyJother'];
const dueSessions = [
  ['no access token', { access_token: null, expires_at: now - 60 }],
  ['another access token', { access_token: 'eyJother', expires_at: now - 60 }],
  ['a text end time', { access_token: 'eyJother', expires_at: `${now - 60}` }],
  // A client could renew these while the handler still runs.
  ['an end in 91 s', { access_token: 'eyJother', expires_at: now + 91 }],
  ['an end in 5 min', { access_token: 'eyJother', expires_at: now + 300 }],
] as const;

describe('a stored session the handler could renew', () => {
  it.each(
    headers.flatMap((header) =>
      dueSessions.map(([label, session]) => [header, label, session] as const)
    )
  )(
    'is answered with "try again" for Authorization %s and %s',
    async (header, _label, session) => {
      const response = await enforceRequiredMfaRequest(
        request({ ...session, refresh_token: 'refresh' }, header)
      );
      expect(response?.status).toBe(503);
      expect(await response?.json()).toMatchObject({
        code: 'AUTH_UNAVAILABLE',
      });
      expect(mocks.getUser).not.toHaveBeenCalled();
    }
  );

  it.each(['ttr_x', 'Bearer eyJother'])(
    'stops at the shared API guard that every app runs (%s)',
    async (header) => {
      const response = await guardApiProxyRequest(
        request(
          { access_token: null, expires_at: now - 60, refresh_token: 'r' },
          header
        ),
        { prefixBase: 'proxy:test:api' }
      );
      expect(response?.status).toBe(503);
    }
  );
});

describe('a stored session without a usable access token', () => {
  it.each([
    ['null', { access_token: null, expires_at: now + HOUR }],
    ['empty', { access_token: '', expires_at: now + HOUR }],
    ['missing', { expires_at: now + HOUR }],
    ['with an unreadable end', { access_token: 'eyJa', expires_at: 'soon' }],
  ])('is unauthenticated: %s', async (_label, session) => {
    for (const header of headers) {
      const response = await enforceRequiredMfaRequest(
        request({ ...session, refresh_token: 'refresh' }, header)
      );
      expect(response?.status).toBe(401);
    }
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
});

describe('requests that work as before', () => {
  it('looks up a bearer token once when there is no session cookie', async () => {
    const response = await enforceRequiredMfaRequest(
      request(null, 'Bearer eyJbearer')
    );
    expect(response).toBeNull();
    expect(mocks.getUser).toHaveBeenCalledExactlyOnceWith('eyJbearer');
  });

  it.each(['x', 'ttr_x', 'Bearer ttr_x'])(
    'looks nothing up for %s without a session cookie',
    async (header) => {
      expect(await enforceRequiredMfaRequest(request(null, header))).toBeNull();
      expect(mocks.getUser).not.toHaveBeenCalled();
    }
  );

  it('looks a settled session up once', async () => {
    const response = await enforceRequiredMfaRequest(
      request({
        access_token: 'eyJcookie',
        expires_at: now + HOUR,
        refresh_token: 'refresh',
      })
    );
    expect(response).toBeNull();
    expect(mocks.getUser).toHaveBeenCalledExactlyOnceWith('eyJcookie');
  });

  it('accepts a session that ends soon when nothing can renew it', async () => {
    // A mounted app receives the session without its refresh token.
    const response = await enforceRequiredMfaRequest(
      request({
        access_token: 'eyJcookie',
        expires_at: now + 60,
        refresh_token: '',
      })
    );
    expect(response).toBeNull();
    expect(mocks.getUser).toHaveBeenCalledExactlyOnceWith('eyJcookie');
  });
});

describe('a credential with more than one reading', () => {
  const settled = {
    access_token: 'eyJcookie',
    expires_at: now + HOUR,
    refresh_token: 'refresh',
  };

  it.each(
    ['\u00a0', '\u2003', '\ufeff', '\v', '\f'].flatMap((space) =>
      ['eyJbearer', 'ttr_app_header.payload.signature'].flatMap((token) =>
        [`Bearer ${token}${space}`, `Bearer ${space}${token}`].flatMap(
          (value) => [[value, null] as const, [value, settled] as const]
        )
      )
    )
  )('is unauthenticated: %j with session %j', async (value, session) => {
    const incoming = request(session);
    const get = incoming.headers.get.bind(incoming.headers);
    // Characters above U+00FF cannot be put in a `Headers` object.
    vi.spyOn(incoming.headers, 'get').mockImplementation((name) =>
      name.toLowerCase() === 'authorization' ? value : get(name)
    );
    const response = await enforceRequiredMfaRequest(incoming);
    expect(response?.status).toBe(401);
    expect(await response?.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it.each([
    'a=1;\ttuturuuu_app_session=x',
    'a=1;\tsb-project-auth-token=x',
    'tuturuuu_app_session=%E0%A4%A',
  ])('is unauthenticated: cookie %j', async (cookie) => {
    const response = await guardApiProxyRequest(
      new NextRequest('https://mail.tuturuuu.com/api/v1/workspaces', {
        headers: { cookie, 'user-agent': 'vitest' },
      }),
      { prefixBase: 'proxy:test:api' }
    );
    expect(response?.status).toBe(401);
  });

  it('is dropped by the browser, so that signing in works again', async () => {
    const signIn = (cookie: string) =>
      guardApiProxyRequest(
        new NextRequest('https://tuturuuu.com/api/v1/auth/password-login', {
          headers: { cookie, 'user-agent': 'vitest' },
        }),
        { prefixBase: 'proxy:test:api' }
      );
    const part = 'sb-project-auth-token';
    const response = await signIn(`${part}.0=a; ${part}.1=%; theme=dark`);
    expect(response?.status).toBe(401);
    expect(await response?.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
    const cleared = response?.headers.getSetCookie() ?? [];
    for (const name of [`${part}.0`, `${part}.1`])
      for (const scope of ['Secure', 'Domain=.tuturuuu.com'])
        expect(cleared).toContainEqual(
          expect.stringMatching(
            new RegExp(`^${name}=; Path=/; Max-Age=0;.*${scope}$`)
          )
        );
    expect(cleared).toHaveLength(4);
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(await signIn('theme=dark')).toBeNull();
  });

  it('leaves the cookies alone when only the header is unclear', async () => {
    const response = await enforceRequiredMfaRequest(
      request(settled, 'Bearer  a b')
    );
    expect(response?.status).toBe(401);
    expect(response?.headers.getSetCookie()).toEqual([]);
  });

  it('accepts a session that can be used but not renewed', async () => {
    const incoming = request({ ...settled, expires_at: 0, refresh_token: '' });
    expect(await enforceRequiredMfaRequest(incoming)).toBeNull();
    expect(mocks.getUser).toHaveBeenCalledExactlyOnceWith('eyJcookie');
  });
});

describe('a request body that takes long', () => {
  // The session has 331 s left when the request arrives.
  const upload = (seconds: number) => {
    const start = Date.now();
    let read = false;
    const clock = vi
      .spyOn(Date, 'now')
      .mockImplementation(() => start + (read ? seconds * 1000 : 0));
    const session = Buffer.from(
      JSON.stringify({
        access_token: 'eyJcookie',
        expires_at: Math.floor(start / 1000) + 332,
        refresh_token: 'refresh',
      })
    ).toString('base64url');
    const init = {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `sb-project-auth-token=base64-${session}`,
        'user-agent': 'vitest',
      },
      body: new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            read = true;
            controller.enqueue(new TextEncoder().encode('{"title":"x"}'));
            controller.close();
          },
        },
        // Nothing is sent before the first read.
        { highWaterMark: 0 }
      ),
      duplex: 'half' as const,
    };
    return guardApiProxyRequest(
      new NextRequest('https://mail.tuturuuu.com/api/v1/workspaces', init),
      { prefixBase: 'proxy:test:api' }
    ).finally(() => clock.mockRestore());
  };

  it('is refused once the session could be renewed again', async () => {
    const response = await upload(300);
    expect(response?.status).toBe(503);
    expect(mocks.getUser).toHaveBeenCalledExactlyOnceWith('eyJcookie');
  });

  it('is accepted while the session stays settled', async () => {
    expect(await upload(0)).toBeNull();
  });
});
