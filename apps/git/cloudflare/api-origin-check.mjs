import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { request } from 'node:https';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import { startNativeAbuseGuard } from '../../../scripts/ci/fixtures/native-abuse-guard.mjs';
import { createLoopbackTlsFixture } from '../../../scripts/ci/fixtures/native-loopback-tls.mjs';

const CENTRAL = 'https://tuturuuu.com';
const STORED = 'https://central.invalid';
const SUPABASE = 'https://gitfixture.supabase.co';
const PROFILE = '/api/v1/users/me/profile';
const user = {
  id: '5b0f4ab2-3e0f-4a53-9a39-8f6f6a1f2f10',
  email: 'git-native@example.test',
  aud: 'authenticated',
  role: 'authenticated',
  app_metadata: {},
  user_metadata: {},
  factors: [],
  created_at: '2026-10-01T00:00:00Z',
};

function createSession(secondsLeft) {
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
    refresh_token: 'fixture-refresh',
    token_type: 'bearer',
    user,
  };
}

function sessionCookieName(supabaseUrl) {
  return `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
}

function sessionCookie(supabaseUrl, session) {
  return `${sessionCookieName(supabaseUrl)}=base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`;
}

/** The access token inside a forwarded session cookie, chunked or not. */
function forwardedToken(cookieHeader) {
  const chunks = (cookieHeader ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => /^sb-[^=]+-auth-token(?:\.\d+)?=/u.test(part))
    .sort();
  const value = chunks
    .map((part) => part.slice(part.indexOf('=') + 1))
    .join('');
  if (!value.startsWith('base64-')) return null;
  return JSON.parse(Buffer.from(value.slice(7), 'base64url').toString('utf8'))
    .access_token;
}

/** The cookie names forwarded to Web, sorted. */
function forwardedCookieNames(cookieHeader) {
  return (cookieHeader ?? '')
    .split(';')
    .map((part) => part.trim().split('=')[0])
    .filter(Boolean)
    .sort();
}

/**
 * Starts the emitted Worker with every Web origin setting naming another host.
 * Signed-in calls must still reach the reviewed origin, and nothing but that
 * origin and Supabase may be contacted. The caller passes its local runtime.
 */
export async function checkApiOrigin(t, sdk) {
  const { configPath, config } = readNativeRuntimeConfig(resolve('.'));
  const supabase = config.vars.NEXT_PUBLIC_SUPABASE_URL ?? SUPABASE;
  const scratch = await mkdtemp(join(tmpdir(), 'git-api-origin-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const envFile = join(scratch, 'empty.env');
  await writeFile(envFile, '', { mode: 0o600 });
  const registry = join(scratch, 'registry');
  await mkdir(registry);
  const guardBindings = await startNativeAbuseGuard(t, sdk, registry);
  const { ca, httpsCertPath, httpsKeyPath } =
    await createLoopbackTlsFixture(scratch);
  const egress = [];
  const central = [];
  const renewed = createSession(3600);
  const worker = await sdk.unstable_startWorker({
    config: configPath,
    envFiles: [envFile],
    sendMetrics: false,
    bindings: {
      ...guardBindings,
      ...Object.fromEntries(
        Object.entries({
          NODE_ENV: 'development',
          NEXT_PUBLIC_SUPABASE_URL: supabase,
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_only',
          SUPABASE_SECRET_KEY: 'synthetic-server-key',
          ENCRYPTION_MASTER_KEY: 'synthetic-encryption-key',
          TUTURUUU_APP_COORDINATION_SECRET: 'synthetic-coordination-key',
          // Every setting that could name a Web origin holds another one.
          INTERNAL_WEB_API_ORIGIN: STORED,
          NEXT_PUBLIC_WEB_APP_URL: STORED,
          WEB_APP_URL: STORED,
          NEXT_PUBLIC_APP_URL: STORED,
        }).map(([name, value]) => [name, { type: 'plain_text', value }])
      ),
    },
    build: { bundle: false, processEntrypoint: false },
    dev: {
      remote: false,
      watch: false,
      persist: false,
      inspector: false,
      liveReload: false,
      generateTypes: false,
      enableContainers: false,
      registry,
      server: {
        hostname: '127.0.0.1',
        port: 0,
        secure: true,
        httpsCertPath,
        httpsKeyPath,
      },
      origin: { secure: true },
      inferOriginFromRoutes: false,
      routeRequestsByRoutes: false,
      auth: () => {
        throw new Error('Provider authentication forbidden');
      },
      async outboundService(outgoing) {
        const url = new URL(outgoing.url);
        egress.push(`${url.origin}${url.pathname}`);
        if (
          url.origin === supabase &&
          (url.pathname === '/auth/v1/user' ||
            url.pathname === `/auth/v1/admin/users/${user.id}`)
        )
          return Response.json(user);
        if (url.origin === supabase && url.pathname === '/auth/v1/token')
          return Response.json(renewed);
        if (url.origin === CENTRAL) {
          const authorization = outgoing.headers.get('authorization');
          central.push({
            authorization,
            body: await outgoing.text(),
            cookies: forwardedCookieNames(outgoing.headers.get('cookie')),
            method: outgoing.method,
            path: `${url.pathname}${url.search}`,
            token: forwardedToken(outgoing.headers.get('cookie')),
          });
          // A redirect out of Web must not carry the caller's token along.
          if (url.pathname.startsWith('/api/v1/auth/cross-app-'))
            return new Response(null, {
              status: 307,
              headers: { location: `${STORED}${url.pathname}` },
            });
          // Web prefers a bearer over the provider cookies and refuses an
          // app-session audience a route does not list, so a forwarded bearer
          // is answered as Web answers it.
          if (authorization && url.pathname === PROFILE)
            return Response.json({ error: 'Unauthorized' }, { status: 401 });
          if (url.pathname === PROFILE) return Response.json({ id: user.id });
        }
        return Response.json({ error: 'not in the fixture' }, { status: 404 });
      },
    },
  });
  t.after(() => worker.dispose());
  await worker.ready;
  const origin = await worker.url;
  const send = (host, path, { body, headers = {}, method = 'GET' } = {}) =>
    new Promise((resolveResponse, reject) => {
      request(
        {
          hostname: origin.hostname,
          port: origin.port,
          path,
          method,
          headers: {
            host,
            origin: `https://${host}`,
            ...(body && { 'content-type': 'application/json' }),
            ...headers,
          },
          ca,
          servername: '',
        },
        (response) => {
          const chunks = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.on('end', () =>
            resolveResponse({
              status: response.statusCode,
              body: Buffer.concat(chunks).toString('utf8'),
            })
          );
        }
      )
        .on('error', reject)
        .end(body);
    });
  const active = createSession(3600);
  const strangers = () =>
    egress.filter((url) => ![CENTRAL, supabase].includes(new URL(url).origin));

  for (const [host, base] of [
    ['git.tuturuuu.com', ''],
    ...(process.env.VITE_GIT_NATIVE_PROFILE === 'production'
      ? [['tuturuuu.com', '/git']]
      : []),
  ]) {
    const call = async (path, init) => {
      egress.length = 0;
      central.length = 0;
      return send(host, `${base}${path}`, init);
    };
    const signedOut = await call(PROFILE);
    assert.equal(signedOut.status, 401, `${host}: ${signedOut.body}`);
    assert.deepEqual(egress, [], 'a refused call must not leave the Worker');

    // The mount withholds the refresh token, so only the app's own host can
    // renew an expired session.
    for (const [session, expected] of [
      [active, active],
      ...(base ? [] : [[createSession(-60), renewed]]),
    ]) {
      // A client-supplied bearer and app-session cookie are never forwarded.
      const headers = {
        authorization: 'Bearer ttr_app_client_supplied',
        cookie: [
          sessionCookie(supabase, session),
          'tuturuuu_app_session=ttr_app_client_supplied',
        ].join('; '),
      };
      const read = await call(`${PROFILE}?full=1`, { headers });
      assert.equal(read.status, 200, `${host}: ${read.body}`);
      assert.deepEqual(JSON.parse(read.body), { id: user.id });
      assert.deepEqual(central, [
        {
          authorization: null,
          body: '',
          cookies: [sessionCookieName(supabase)],
          method: 'GET',
          path: `${PROFILE}?full=1`,
          token: expected.access_token,
        },
      ]);
      assert.deepEqual(strangers(), []);
    }

    if (base) {
      const cookie = sessionCookie(supabase, createSession(-60));
      const expired = await call(PROFILE, { headers: { cookie } });
      assert.equal(expired.status, 401, `${host}: ${expired.body}`);
      assert.deepEqual(central, [], 'an expired session must not reach Web');
      assert.deepEqual(strangers(), []);
    }

    const body = JSON.stringify({ display_name: 'Fixture' });
    const write = await call(PROFILE, {
      body,
      headers: { cookie: sessionCookie(supabase, active) },
      method: 'PATCH',
    });
    assert.equal(write.status, 200, `${host}: ${write.body}`);
    assert.deepEqual(central, [
      {
        authorization: null,
        body,
        cookies: [sessionCookieName(supabase)],
        method: 'PATCH',
        path: PROFILE,
        token: active.access_token,
      },
    ]);
    assert.deepEqual(strangers(), []);
  }

  // The mount refuses these two routes; only the app's own host serves them.
  for (const [path, body] of [
    ['/api/auth/verify-app-token', { token: 'one-use-handoff' }],
    ['/api/auth/refresh-app-session', { refreshToken: 'fixture-refresh' }],
  ]) {
    egress.length = 0;
    central.length = 0;
    const response = await send('git.tuturuuu.com', path, {
      body: JSON.stringify(body),
      method: 'POST',
    });
    assert.equal(response.status, 401, `${path}: ${response.body}`);
    assert.equal(central.length, 1, `${path} asks the reviewed origin once`);
    assert.deepEqual(strangers(), [], `${path} must not follow a redirect`);
  }
}
