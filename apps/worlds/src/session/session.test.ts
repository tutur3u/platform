import { createHash } from 'node:crypto';
import {
  APP_REDEEM_PROOF_HEADER,
  createAppRedeemProof,
} from '@tuturuuu/auth/app-redeem-proof';
import {
  APP_LOGOUT_COOKIE_NAME,
  createAppSessionToken,
} from '@tuturuuu/auth/app-session-core';
import { afterEach, expect, test, vi } from 'vitest';
import {
  handleWorldsSession,
  isWorldsConsolidationEnabled,
  resolveWorldsActor,
} from './session.ts';

const origin = 'https://tuturuuu.com';
const secret = 'synthetic-worlds-session-fixture-key';
const env = {
  WORLDS_VIEWER_ORIGIN: origin,
  TUTURUUU_APP_COORDINATION_SECRET: secret,
};
const loginState = '__Secure-worlds_login_state';
const sessionCookie = '__Secure-worlds_session';
const cookieScope = 'Path=/worlds';
const handoffToken = 'a'.repeat(64);

function issueSession(
  targetApp = 'worlds',
  now = Date.now(),
  userId = 'actor-1'
) {
  return createAppSessionToken(
    { targetApp, userId, expiresInSeconds: 120 },
    { secret, now: new Date(now) }
  ).token;
}

function cookieValue(response: Response, name: string) {
  return response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(name + '='))
    ?.split(';')[0];
}

async function begin(nextUrl?: string) {
  const url = new URL('/worlds/login?lang=vi', origin);
  if (nextUrl) url.searchParams.set('nextUrl', nextUrl);
  const response = await handleWorldsSession(new Request(url), env);
  const login = new URL(response.headers.get('Location') ?? '');
  const callback = new URL(login.searchParams.get('returnUrl') ?? '');
  const cookie = cookieValue(response, loginState) ?? '';
  const [state = '', verifier = ''] = cookie
    .slice(loginState.length + 1)
    .split('.');
  callback.searchParams.set('targetApp', 'worlds');
  callback.searchParams.set('token', handoffToken);
  return { response, login, callback, cookie, state, verifier };
}

function stubRedemption(targetApp = 'worlds', userId = 'actor-1') {
  const session = issueSession(targetApp);
  const fetch = vi.fn(async (_request: Request) =>
    Response.json({ valid: true, userId, appSessionToken: session })
  );
  vi.stubGlobal('fetch', fetch);
  return { fetch, session };
}

afterEach(() => vi.unstubAllGlobals());

test('binds the mounted login and callback to S256 and redeems with the Worlds worker proof', async () => {
  const { response, login, callback, cookie, state, verifier } = await begin();
  expect(response.status).toBe(303);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
  expect(response.headers.getSetCookie()).toEqual([
    `${cookie}; ${cookieScope}; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
  ]);
  expect(login.pathname).toBe('/api/v1/auth/cross-app-return');
  expect(login.searchParams.get('code_challenge_method')).toBe('S256');
  expect(login.searchParams.get('code_challenge')).toBe(
    createHash('sha256').update(verifier).digest('base64url')
  );
  expect(callback.origin).toBe(origin);
  expect(callback.pathname).toBe('/worlds/verify-token');
  expect(callback.searchParams.get('nextUrl')).toBe(
    `/worlds?state=${state}&lang=vi`
  );

  const { fetch, session } = stubRedemption();
  const completed = await handleWorldsSession(
    new Request(callback, { headers: { cookie } }),
    env
  );
  expect(completed.status).toBe(303);
  expect(completed.headers.get('Location')).toBe('/worlds?lang=vi');
  expect(completed.headers.get('Cache-Control')).toBe('no-store');
  expect(completed.headers.get('Referrer-Policy')).toBe('no-referrer');
  expect(completed.headers.getSetCookie()).toEqual([
    `${loginState}=; ${cookieScope}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    expect.stringMatching(
      /^__Secure-worlds_join=[a-f0-9]{32}; Path=\/worlds; Max-Age=\d+; Secure; SameSite=Lax$/
    ),
    expect.stringMatching(
      new RegExp(
        `^${sessionCookie}=${session.replaceAll('.', '\\.')}; Path=/worlds; Max-Age=\\d+; HttpOnly; Secure; SameSite=Lax$`
      )
    ),
  ]);
  expect(fetch).toHaveBeenCalledTimes(1);
  const request = fetch.mock.calls[0]?.[0];
  expect(request?.url).toBe(origin + '/api/v1/auth/cross-app-token/verify');
  expect(request?.method).toBe('POST');
  expect(request?.redirect).toBe('manual');
  expect(request?.headers.get(APP_REDEEM_PROOF_HEADER)).toBe(
    createAppRedeemProof('worlds', handoffToken, secret)
  );
  expect(await request?.json()).toEqual({
    token: handoffToken,
    targetApp: 'worlds',
    codeVerifier: verifier,
  });
});

test('returns a hall sign-in to the same booth and language', async () => {
  const { callback, cookie } = await begin('/worlds/explore?booth=5&lang=vi');
  stubRedemption();
  const completed = await handleWorldsSession(
    new Request(callback, { headers: { cookie } }),
    env
  );
  expect(completed.status).toBe(303);
  expect(completed.headers.get('Location')).toBe(
    '/worlds/explore?booth=5&lang=vi'
  );
});

test('redeems the legacy viewer handoff only after returning to the mount', async () => {
  const legacyOrigin = 'https://worlds.tuturuuu.com';
  const legacyEnv = { ...env, WORLDS_VIEWER_ORIGIN: legacyOrigin };
  const login = await handleWorldsSession(
    new Request(legacyOrigin + '/worlds/login'),
    legacyEnv
  );
  const handoff = new URL(login.headers.get('Location') ?? '');
  const callback = new URL(handoff.searchParams.get('returnUrl') ?? '');
  expect(callback.pathname).toBe('/verify-token');
  expect(callback.origin).toBe(legacyOrigin);
  const cookie = cookieValue(login, loginState) ?? '';

  callback.searchParams.set('targetApp', 'worlds');
  callback.searchParams.set('token', handoffToken);
  const { fetch } = stubRedemption();
  const alias = await handleWorldsSession(new Request(callback), legacyEnv);
  expect(alias.status).toBe(303);
  expect(alias.headers.get('Referrer-Policy')).toBe('no-referrer');
  expect(fetch).not.toHaveBeenCalled();

  const location = alias.headers.get('Location') ?? '';
  expect(location.startsWith('/worlds/verify-token?')).toBe(true);
  const completed = await handleWorldsSession(
    new Request(new URL(location, legacyOrigin), { headers: { cookie } }),
    legacyEnv
  );
  expect(completed.status).toBe(303);
  expect(completed.headers.get('Location')).toBe('/worlds');
  expect(fetch).toHaveBeenCalledTimes(1);
});

test.each([
  ['/worlds/explore', '/worlds/explore?lang=vi'],
  ['/worlds/mind', '/worlds/mind?lang=vi'],
  ['/worlds/mind/note?tab=recent', '/worlds/mind/note?tab=recent&lang=vi'],
  ['/worlds/labs', '/worlds/labs?lang=vi'],
  ['/worlds/labs/lab', '/worlds/labs/lab?lang=vi'],
  ['/worlds/hive/lab?tab=results', '/worlds/labs/lab?tab=results&lang=vi'],
  ['/worlds/studio', '/worlds/studio?lang=vi'],
  [
    '/worlds/studio/draft?q=my%20world',
    '/worlds/studio/draft?q=my+world&lang=vi',
  ],
])('returns from login to %s', async (destination, expected) => {
  const { callback, cookie } = await begin(destination);
  stubRedemption();
  const response = await handleWorldsSession(
    new Request(callback, { headers: { cookie } }),
    env
  );
  expect(response.status).toBe(303);
  expect(response.headers.get('Location')).toBe(expected);
});

test.each([
  '//evil.test/worlds',
  'https://tuturuuu.com/worlds',
  '/worlds-other',
  '/worlds/private',
  '/worlds/explore/admin',
  '/worlds/studio//evil.test',
  '/worlds/mind/../../login',
  '/worlds/studio/%2e%2e/labs',
  '/worlds/mind/%2Fadmin',
  '/worlds/mind/%5Cadmin',
  '/worlds/labs/%252Fadmin',
  '/worlds/labs/\\admin',
  '/worlds/labs#fragment',
  '/worlds/labs?q=%23fragment',
  '/worlds/mind?q=%0d%0a',
  '/worlds/studio?q=\r\n',
])(
  'rejects unsafe nextUrl %s before issuing or redeeming a handoff',
  async (destination) => {
    const login = new URL('/worlds/login', origin);
    login.searchParams.set('nextUrl', destination);
    const rejected = await handleWorldsSession(new Request(login), env);
    expect(rejected.status).toBe(400);
    expect(rejected.headers.getSetCookie()).toEqual([]);

    const { callback, cookie, state } = await begin();
    callback.searchParams.set(
      'nextUrl',
      `${destination}${destination.includes('?') ? '&' : '?'}state=${state}`
    );
    const { fetch } = stubRedemption();
    const response = await handleWorldsSession(
      new Request(callback, { headers: { cookie } }),
      env
    );
    expect(response.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  }
);

test('rejects inconsistent state, audience, origin, or a fenced callback before redemption', async () => {
  const { callback, cookie } = await begin();
  const wrongState = new URL(callback);
  wrongState.searchParams.set('nextUrl', '/worlds?state=wrong');
  const wrongAudience = new URL(callback);
  wrongAudience.searchParams.set('targetApp', 'web');
  const { fetch } = stubRedemption();
  for (const request of [
    new Request(callback),
    new Request(wrongState, { headers: { cookie } }),
    new Request(wrongAudience, { headers: { cookie } }),
    new Request(callback, {
      headers: { cookie: `${cookie}; ${APP_LOGOUT_COOKIE_NAME}=1` },
    }),
  ]) {
    expect((await handleWorldsSession(request, env)).status).toBe(401);
  }
  expect(
    (
      await handleWorldsSession(
        new Request(callback, {
          headers: { cookie, Origin: 'https://sibling.tuturuuu.com' },
        }),
        env
      )
    ).status
  ).toBe(403);
  expect(
    (
      await handleWorldsSession(
        new Request(
          new URL(callback.pathname + callback.search, 'https://example.test'),
          { headers: { cookie } }
        ),
        env
      )
    ).status
  ).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  ['web', 'actor-1'],
  ['worlds', 'actor-2'],
])(
  'rejects a redeemed session with audience %s or mismatched actor %s',
  async (targetApp, userId) => {
    const { callback, cookie } = await begin();
    stubRedemption(targetApp, userId);
    const response = await handleWorldsSession(
      new Request(callback, { headers: { cookie } }),
      env
    );
    expect(response.status).toBe(401);
    expect(cookieValue(response, sessionCookie)).toBeUndefined();
  }
);

test('logout requires a same-origin POST and clears all mount cookies', async () => {
  const url = origin + '/worlds/logout';
  const deniedHeaders: HeadersInit[] = [
    {},
    { Origin: 'https://sibling.tuturuuu.com' },
  ];
  for (const headers of deniedHeaders) {
    const response = await handleWorldsSession(
      new Request(url, { method: 'POST', headers }),
      env
    );
    expect(response.status).toBe(403);
    expect(response.headers.getSetCookie()).toEqual([]);
  }
  expect((await handleWorldsSession(new Request(url), env)).status).toBe(405);
  const response = await handleWorldsSession(
    new Request(url, { method: 'POST', headers: { Origin: origin } }),
    { WORLDS_VIEWER_ORIGIN: origin }
  );
  expect(response.status).toBe(303);
  expect(response.headers.get('Location')).toBe('/worlds');
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(response.headers.getSetCookie()).toEqual([
    `__Secure-worlds_join=; ${cookieScope}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    `${sessionCookie}=; ${cookieScope}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    `${loginState}=; ${cookieScope}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
  ]);
});

test('resolves only a live Worlds actor on the configured origin and mount', () => {
  const now = 1_800_000_000_000;
  const cookie = `${sessionCookie}=${issueSession('worlds', now)}`;
  const request = (value = cookie, url = origin + '/worlds/mind') =>
    new Request(url, { headers: { cookie: value } });
  expect(resolveWorldsActor(request(), env, now)).toEqual({
    id: 'actor-1',
    sessionExpiresAt: now / 1000 + 120,
  });
  expect(resolveWorldsActor(request(), env, now + 120_000)).toBeNull();
  expect(resolveWorldsActor(request(), {}, now)).toBeNull();
  for (const denied of [
    request(''),
    request(cookie.replace('__Secure-', '__Host-')),
    request(`${cookie}; ${cookie}`),
    request(`${cookie}; ${APP_LOGOUT_COOKIE_NAME}=1`),
    request(`${sessionCookie}=${issueSession('web', now)}`),
    request(cookie, 'https://example.test/worlds'),
    request(cookie, origin + '/worlds-other'),
  ]) {
    expect(resolveWorldsActor(denied, env, now)).toBeNull();
  }
});

test('enables consolidation only for the explicit flag value', () => {
  expect(isWorldsConsolidationEnabled({})).toBe(false);
  for (const value of ['', 'false', '1', 'TRUE', ' true']) {
    expect(
      isWorldsConsolidationEnabled({ WORLDS_CONSOLIDATION_ENABLED: value })
    ).toBe(false);
  }
  expect(
    isWorldsConsolidationEnabled({ WORLDS_CONSOLIDATION_ENABLED: 'true' })
  ).toBe(true);
});

test('a matched Web account returns to the hall without joining', async () => {
  const { callback, cookie } = await begin('/worlds/explore');
  stubRedemption();
  for (const matches of [false, true]) {
    const result = await handleWorldsSession(
      new Request(callback, { headers: { cookie } }),
      env,
      async () => matches
    );
    expect(result.status).toBe(matches ? 303 : 401);
    expect(result.headers.get('Location')).toBe(
      matches ? '/worlds/explore?lang=vi' : null
    );
    expect(Boolean(cookieValue(result, sessionCookie))).toBe(matches);
  }
});

test.each([
  ['en', 'Please start again'],
  ['vi', 'Vui lòng bắt đầu lại'],
])(
  'lost or stale state offers one explicit %s sign-in',
  async (lang, title) => {
    const { callback, cookie, state } = await begin('/worlds/explore');
    callback.searchParams.set(
      'nextUrl',
      `/worlds/explore?lang=${lang}&state=${state}`
    );
    const { fetch } = stubRedemption();
    for (const value of [
      '',
      cookie + '; ' + cookie,
      cookie.replace(state, 'x'.repeat(22)),
    ]) {
      const result = await handleWorldsSession(
        new Request(callback, { headers: { cookie: value } }),
        env
      );
      expect(result.status).toBe(401);
      expect(result.headers.get('Location')).toBeNull();
      expect(result.headers.getSetCookie()).toEqual([]);
      const html = await result.text();
      expect(html).toContain(title);
      expect(html.match(/<button/g)).toHaveLength(1);
      expect(html).toContain('action="/worlds/login"');
      expect(html).not.toContain(handoffToken);
      expect(html).not.toContain(state);
    }
    expect(fetch).not.toHaveBeenCalled();
  }
);

test('adding an account without a handoff offers a safe restart without redeeming', async () => {
  const { callback, cookie, state } = await begin('/worlds/explore');
  callback.searchParams.delete('token');
  callback.searchParams.delete('targetApp');
  const { fetch } = stubRedemption();
  for (const url of [
    callback,
    new URL('/worlds/verify-token', origin),
    new URL('/worlds/verify-token?nextUrl=//example.invalid', origin),
  ]) {
    const result = await handleWorldsSession(
      new Request(url, { headers: { cookie } }),
      env
    );
    expect(result.status).toBe(401);
    expect(result.headers.get('Location')).toBeNull();
    const html = await result.text();
    expect(html).toContain(
      url === callback ? 'Vui lòng bắt đầu lại' : 'Please start again'
    );
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('value="/worlds/explore');
    expect(html).not.toContain('example.invalid');
    expect(html).not.toContain(state);
  }
  expect(fetch).not.toHaveBeenCalled();
});
