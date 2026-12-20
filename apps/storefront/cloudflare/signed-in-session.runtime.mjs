import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import {
  STAGING_FIXTURE_BINDINGS,
  startFixtureWorker,
} from './runtime-fixture.mjs';

// The proxies refresh the Supabase session inside the Worker and read the
// public URL and publishable key from its bindings on every request: the build
// inlines those values into the browser bundle only.
const KEY = 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY';
const URL_NAME = 'NEXT_PUBLIC_SUPABASE_URL';
const FIXTURE_URL = 'https://storefrontfixture.supabase.co';
const CENTRAL = 'https://central.invalid';
const PROFILE_API = '/api/v1/users/me/profile';
const user = {
  id: '5b0f4ab2-3e0f-4a53-9a39-8f6f6a1f2f10',
  email: 'storefront-native@example.test',
  aud: 'authenticated',
  role: 'authenticated',
  app_metadata: {},
  user_metadata: {},
  factors: [],
  created_at: '2026-10-01T00:00:00Z',
};

function createSession({ refreshToken, secondsLeft }) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    sub: user.id,
    email: user.email,
    role: 'authenticated',
    aud: 'authenticated',
    aal: 'aal1',
    iat: now - 7200,
    exp: now + secondsLeft,
    session_id: '0f1c5c2e-8c5c-4c5e-9a54-1d8f5f6c7a11',
  })}`;
  const signature = createHmac('sha256', 'fixture')
    .update(unsigned)
    .digest('base64url');
  return {
    access_token: `${unsigned}.${signature}`,
    expires_at: now + secondsLeft,
    expires_in: secondsLeft,
    refresh_token: refreshToken,
    token_type: 'bearer',
    user,
  };
}

const authCookieName = (supabaseUrl) =>
  `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;

const sessionCookie = (supabaseUrl, session) =>
  `${authCookieName(supabaseUrl)}=base64-${Buffer.from(
    JSON.stringify(session)
  ).toString('base64url')}`;

/** The cookies a browser holds after `response`: the last write wins. */
function browserCookies(response, name) {
  const held = new Map();
  for (const header of response.headers['set-cookie'] ?? []) {
    const [pair, ...attributes] = header.split(/;\s*/u);
    const key = pair.slice(0, pair.indexOf('='));
    if (key !== name && !key.startsWith(`${name}.`)) continue;
    const domain = attributes.find((part) => /^domain=/iu.test(part)) ?? '';
    held.set(`${key} ${domain.toLowerCase()}`, {
      domain: domain.slice('domain='.length),
      live: !attributes.some((part) => /^max-age=0$/iu.test(part)),
      pair,
    });
  }
  return [...held.values()].filter((cookie) => cookie.live);
}

/** The session a browser stored, joined from its cookie chunks. */
function storedSession(cookies) {
  const value = cookies
    .map(({ pair }) => pair.slice(pair.indexOf('=') + 1))
    .join('');
  return JSON.parse(
    Buffer.from(value.replace(/^base64-/u, ''), 'base64url').toString()
  );
}

async function start(t, bindings = {}) {
  const apiKeys = new Set();
  const centralAuthorization = [];
  const inventoryCalls = [];
  const refreshTokens = [];
  const upstream = [];
  const supabase = {};
  const worker = await startFixtureWorker(t, {
    // A production artifact must carry its own public Supabase values.
    bindings: {
      ...(KEY in STAGING_FIXTURE_BINDINGS && { [URL_NAME]: FIXTURE_URL }),
      ...bindings,
    },
    async outboundService(request) {
      const url = new URL(request.url);
      upstream.push(`${url.origin}${url.pathname}`);
      if (url.origin === supabase.url && url.pathname === '/auth/v1/user') {
        apiKeys.add(request.headers.get('apikey'));
        return Response.json(user);
      }
      if (url.origin === supabase.url && url.pathname === '/auth/v1/token') {
        refreshTokens.push((await request.json()).refresh_token);
        return Response.json(
          createSession({ refreshToken: 'fixture-renewed', secondsLeft: 3600 })
        );
      }
      if (url.origin === CENTRAL && url.pathname === PROFILE_API) {
        centralAuthorization.push(request.headers.get('authorization'));
        return Response.json({ id: user.id });
      }
      if (
        url.origin === 'https://inventory.tuturuuu.com' ||
        url.origin === 'https://inventory.invalid'
      ) {
        inventoryCalls.push({
          path: url.pathname,
          authorization: request.headers.get('authorization'),
          cookie: request.headers.get('cookie'),
        });
        const response = Response.json({ ok: true });
        response.headers.append(
          'set-cookie',
          'inventory_internal=leak; Path=/'
        );
        response.headers.append('set-cookie', 'NEXT_LOCALE=vi; Path=/');
        return response;
      }
      return Response.json({ error: 'not in the fixture' }, { status: 404 });
    },
  });
  supabase.url = worker.config.vars?.[URL_NAME] ?? FIXTURE_URL;
  supabase.key = worker.config.vars?.[KEY] ?? STAGING_FIXTURE_BINDINGS[KEY];
  const visit = (path, cookie) => worker.request(path, { headers: { cookie } });
  const signedInCookie = (secondsLeft) =>
    sessionCookie(
      supabase.url,
      createSession({ refreshToken: 'fixture-refresh', secondsLeft })
    );
  return {
    apiKeys,
    centralAuthorization,
    inventoryCalls,
    request: worker.request,
    signedInCookie,
    refreshTokens,
    supabase,
    upstream,
    signedOut: (path) => worker.request(path),
    signedIn: (path) => visit(path, signedInCookie(3600)),
    signedInExpired: (path) => visit(path, signedInCookie(-60)),
    visit,
  };
}

test(
  'emitted storefront Worker keeps a session and asks others to sign in',
  { timeout: 120000 },
  async (t) => {
    const worker = await start(t);

    const api = await worker.signedIn(PROFILE_API);
    assert.equal(api.status, 200, `${PROFILE_API}: ${api.status}`);
    assert.ok(
      worker.apiKeys.has(worker.supabase.key),
      'the session refresh must use the bound publishable key'
    );

    const orders = await worker.signedIn('/demo/orders');
    assert.equal(
      orders.headers.location,
      undefined,
      'a signed-in visitor must reach their orders, not the login page'
    );
    assert.equal(orders.status, 200);

    assert.equal((await worker.signedOut(PROFILE_API)).status, 401);
    const gated = await worker.signedOut('/demo/orders');
    assert.equal(gated.status, 307);
    const login = new URL(gated.headers.location, 'https://store.tuturuuu.com');
    assert.equal(login.pathname, '/login');
    assert.equal(login.searchParams.get('next'), '/demo/orders');
  }
);

test(
  'emitted storefront Worker hands a renewed session back to the browser',
  { timeout: 120000 },
  async (t) => {
    const worker = await start(t);
    const name = authCookieName(worker.supabase.url);

    for (const path of [PROFILE_API, '/demo/orders']) {
      worker.refreshTokens.length = 0;
      const response = await worker.signedInExpired(path);
      assert.equal(response.status, 200, `${path}: ${response.status}`);
      assert.deepEqual(worker.refreshTokens, ['fixture-refresh'], path);

      const renewed = browserCookies(response, name);
      assert.ok(renewed.length > 0, `${path} must keep the renewed session`);
      for (const { domain } of renewed)
        assert.match(domain, /^\.?tuturuuu\.com$/u, path);
      assert.equal(
        storedSession(renewed).refresh_token,
        'fixture-renewed',
        `${path} must hand back the refresh token that still works`
      );

      const next = await worker.visit(
        path,
        renewed.map(({ pair }) => pair).join('; ')
      );
      assert.equal(next.status, 200, `${path} with the renewed session`);
      assert.deepEqual(worker.refreshTokens, ['fixture-refresh'], path);
    }

    assert.ok(worker.centralAuthorization.length >= 2);
    for (const value of worker.centralAuthorization)
      assert.match(value ?? '', /^Bearer \S+/u);
  }
);

test(
  'emitted storefront Worker refuses to serve without the publishable key',
  { timeout: 120000 },
  async (t) => {
    const worker = await start(t, { [KEY]: '' });

    for (const path of ['/demo', '/api/build-info']) {
      assert.equal((await worker.signedOut(path)).status, 503, path);
      assert.equal((await worker.signedIn(path)).status, 503, path);
    }
    assert.deepEqual(worker.upstream, []);
  }
);

test(
  'emitted storefront Worker isolates mounted Inventory cookies while keeping proxy-minted bearer',
  { timeout: 120000 },
  async (t) => {
    if (process.env.VITE_STOREFRONT_NATIVE_PROFILE !== 'production') {
      t.skip('apex mount is enabled only on the production profile');
      return;
    }
    const worker = await start(t, {
      INVENTORY_APP_URL: 'https://inventory.tuturuuu.com',
    });
    const probe = await worker.request('/storefront/api/build-info', {
      host: 'tuturuuu.com',
    });
    assert.equal(
      probe.status,
      200,
      `production apex mount /storefront/api/build-info must answer 200, got ${probe.status}`
    );

    const cookie = [
      'NEXT_LOCALE=en',
      'other_app_cookie=apex-foreign-secret',
      '__Host-ttr_session=opaque-central-session',
      worker.signedInCookie(3600),
    ].join('; ');
    const signedIn = await worker.request(
      '/storefront/api/v1/inventory/orders',
      {
        host: 'tuturuuu.com',
        headers: {
          authorization: 'Bearer client-spoofed',
          cookie,
        },
      }
    );
    assert.equal(signedIn.status, 200);
    assert.equal(worker.inventoryCalls.length, 1);
    assert.equal(worker.inventoryCalls[0].cookie, null);
    assert.match(worker.inventoryCalls[0].authorization ?? '', /^Bearer \S+/u);
    assert.notEqual(
      worker.inventoryCalls[0].authorization,
      'Bearer client-spoofed'
    );
    const setCookies = signedIn.headers['set-cookie'] ?? [];
    assert.ok(!setCookies.join('\n').includes('inventory_internal'));
    assert.ok(
      setCookies.includes('NEXT_LOCALE=vi; Path=/storefront; Secure'),
      `unexpected mounted set-cookie: ${setCookies.join(', ')}`
    );

    worker.inventoryCalls.length = 0;
    const signedOut = await worker.request(
      '/storefront/api/v1/inventory/storefronts/demo',
      {
        host: 'tuturuuu.com',
        headers: {
          authorization: 'Bearer client-spoofed',
          cookie: 'NEXT_LOCALE=en; other_app_cookie=apex-foreign-secret',
        },
      }
    );
    assert.equal(signedOut.status, 200);
    assert.equal(worker.inventoryCalls.length, 1);
    assert.equal(worker.inventoryCalls[0].cookie, null);
    assert.equal(worker.inventoryCalls[0].authorization, null);
  }
);
