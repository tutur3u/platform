import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build as buildGateway } from 'vite';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import { scriptOpenTags } from './html-tags.mjs';

// Binding families the emitted Research Worker must not declare: it binds
// static assets and plain vars only.
const FORBIDDEN_BINDINGS = [
  'services',
  'd1_databases',
  'r2_buckets',
  'kv_namespaces',
  'vectorize',
  'hyperdrive',
  'analytics_engine_datasets',
  'workflows',
];

// SR-3: the provisioned secrets (research-worker-bindings.json) run with
// canary values; no client asset or response may carry a name or a value.
const SECRET_NAMES = JSON.parse(
  await readFile(
    new URL(
      '../../../scripts/ci/research-worker-bindings.json',
      import.meta.url
    ),
    'utf8'
  )
)
  .bindings.filter(({ source }) => source === 'provisioned')
  .map(({ name }) => name);
const CANARY = `canary-${'5a'.repeat(16)}`;
const SECRET_CANARIES = Object.fromEntries(
  SECRET_NAMES.map((name) => [
    name,
    name.endsWith('_URL') ? `https://${CANARY}.invalid` : CANARY,
  ])
);
// Value shapes of Supabase secret and service-role keys (the same set the
// SR-3 unit test uses); a canary covers the rest.
const KEY_SHAPES = /sb_secret_|service_role|eyJhbGciOi/u;
// NEXT_PUBLIC_* names are public by design (a client chunk may name them);
// their values, and every name and value of a real secret, may not appear.
const SECRET_KEY_NAMES = SECRET_NAMES.filter(
  (name) => !name.startsWith('NEXT_PUBLIC_')
);
const secretLeaks = (text) => [
  ...SECRET_KEY_NAMES.filter((name) => text.includes(name)),
  ...(text.includes(CANARY) ? ['canary value'] : []),
  ...(KEY_SHAPES.test(text) ? ['key-shaped value'] : []),
];

test(
  'the emitted Research Worker serves only the tuturuuu.com/research mount',
  { timeout: 60000 },
  async (t) => {
    const app =
      process.env.RESEARCH_ARTIFACT_DIR ??
      fileURLToPath(new URL('../', import.meta.url));
    const { configPath, config } = readNativeRuntimeConfig(app);
    assert.equal(config.name, 'tuturuuu-research');
    assert.equal(config.workers_dev, false);
    assert.equal(config.preview_urls, false);
    assert.deepEqual(config.routes ?? [], []);
    assert.deepEqual(config.vars, { TUTURUUU_NOINDEX: '1' });
    assert.equal(config.assets.binding, 'ASSETS');
    assert.equal(config.ai, undefined);
    assert.deepEqual(config.durable_objects?.bindings ?? [], []);
    assert.deepEqual(config.queues?.producers ?? [], []);
    assert.deepEqual(config.queues?.consumers ?? [], []);
    for (const key of FORBIDDEN_BINDINGS)
      assert.deepEqual(config[key] ?? [], [], key);

    const root = dirname(configPath);
    const assets = resolve(root, config.assets.directory);
    const entry = resolve(root, config.main);
    const chunks = (await readdir(root, { recursive: true }))
      .filter((name) => /\.m?js$/u.test(name))
      .map((name) => resolve(root, name))
      .filter((path) => path !== entry)
      .sort();
    // Everything the Worker prints, and every upstream call it makes.
    const stdio = [];
    const outbound = [];
    // The same calls in full, and a per-case upstream that replaces the
    // failing default one.
    const calls = [];
    let upstream = null;
    const runtime = new Miniflare(
      convertV4MiniflareOptions({
        handleStructuredLogs: ({ level, message }) =>
          stdio.push(`${level} ${message}`),
        modules: [entry, ...chunks].map((path) => ({ type: 'ESModule', path })),
        modulesRoot: root,
        compatibilityDate: config.compatibility_date,
        compatibilityFlags: config.compatibility_flags,
        bindings: { ...config.vars, ...SECRET_CANARIES },
        // The upstream answers with an error that echoes the request URL and
        // key, so a Worker that relays upstream errors leaks the canary.
        outboundService: async (request) => {
          calls.push(
            `${request.method} ${request.url}\n${[...request.headers].join('\n')}\n${await request.clone().text()}`
          );
          const answer = upstream?.(request);
          if (answer) return answer;
          outbound.push(
            `${request.url} ${request.headers.get('apikey') ?? ''} ${request.headers.get('authorization') ?? ''}`
          );
          return Response.json(
            {
              code: 'XX000',
              message: `upstream said ${request.url}`,
              details: request.headers.get('apikey'),
            },
            { status: 500 }
          );
        },
        serviceBindings: {
          ASSETS: async (request) => {
            const path = new URL(request.url).pathname;
            if (!/^\/assets\/[\w.-]+\.(?:css|js)$/u.test(path)) {
              return new Response(null, { status: 404 });
            }
            return new Response(
              await readFile(resolve(assets, path.slice(1))),
              {
                headers: {
                  'Cache-Control': 'public, max-age=0',
                  'Content-Type': path.endsWith('.css')
                    ? 'text/css'
                    : 'text/javascript',
                },
              }
            );
          },
        },
      })
    );
    t.after(() => runtime.dispose());
    assert.match(process.env.RESEARCH_SOURCE_SHA ?? '', /^[0-9a-f]{40}$/u);
    const call = (path, init) =>
      runtime.dispatchFetch(`https://tuturuuu.com${path}`, {
        redirect: 'manual',
        ...init,
      });

    const build = await call('/research/api/build-info');
    assert.equal(build.status, 200);
    assert.match(build.headers.get('x-robots-tag'), /noindex/u);
    assert.equal(
      (await build.json()).commitHash,
      process.env.RESEARCH_SOURCE_SHA
    );

    // Sign-in hands off to Web's central login and returns only inside the
    // mount; protocol-relative and external targets fall back to the mount.
    for (const [next, expected] of [
      ['/research/en/ws?tab=1', '/research/en/ws?tab=1'],
      ['//evil.example/research', '/research'],
      ['https://evil.example/research', '/research'],
      ['/elsewhere', '/research'],
    ]) {
      const login = await call(
        `/research/login?next=${encodeURIComponent(next)}`
      );
      assert.equal(login.status, 307, next);
      const location = new URL(login.headers.get('location'));
      assert.equal(location.origin, 'https://tuturuuu.com');
      assert.equal(location.pathname, '/login');
      const verify = new URL(location.searchParams.get('returnUrl'));
      assert.equal(verify.origin, 'https://tuturuuu.com');
      assert.equal(verify.pathname, '/verify-token');
      assert.equal(verify.searchParams.get('nextUrl'), expected, next);
      await login.text();
    }

    // A path no route owns renders the document shell without any session
    // read: nonce CSP, Trusted Types and noindex apply to every document.
    const page = await call('/research/zz/a/b/c/d/e', {
      headers: { 'Accept-Language': 'vi' },
    });
    assert.equal(page.status, 404);
    assert.match(page.headers.get('content-type'), /text\/html/u);
    assert.match(page.headers.get('x-robots-tag'), /noindex, nofollow/u);
    const csp = page.headers.get('content-security-policy');
    const nonce = csp?.match(/'nonce-([^']+)'/u)?.[1];
    assert.ok(nonce, 'The document CSP carries a nonce');
    assert.match(csp, /'strict-dynamic'/u);
    const trustedTypes = [
      page.headers.get('content-security-policy-report-only') ?? '',
      csp,
    ].join('; ');
    assert.match(trustedTypes, /require-trusted-types-for 'script'/u);
    assert.match(trustedTypes, /trusted-types default/u);
    const html = await page.text();
    assert.match(html, /<meta name="robots" content="noindex, nofollow"/u);
    const scripts = scriptOpenTags(html);
    assert.ok(scripts.length > 0, 'The document emits its head scripts');
    for (const tag of scripts)
      assert.ok(
        tag.includes(`nonce="${nonce}"`),
        'Every head script carries the document CSP nonce'
      );
    assert.doesNotMatch(html, /dangerouslySetInnerHTML/u);

    for (const [url, label] of [
      ['https://tuturuuu.com/', 'apex root'],
      ['https://tuturuuu.com/researchlab', 'sibling prefix'],
      ['https://research.tuturuuu.com/research', 'legacy host'],
      ['https://tuturuuu.com.evil.example/research', 'look-alike host'],
    ]) {
      const response = await runtime.dispatchFetch(url, { redirect: 'manual' });
      assert.equal(response.status, 404, label);
      await response.text();
    }

    const clientLeaks = [];
    for (const name of await readdir(assets, { recursive: true })) {
      const file = resolve(assets, name);
      const text = await readFile(file, 'utf8').catch(() => '');
      for (const leak of secretLeaks(text))
        clientLeaks.push(`${name}: ${leak}`);
    }
    assert.deepEqual(clientLeaks, [], 'client assets carry no secret');
    for (const [path, init] of [
      ['/research/api/build-info'],
      ['/research/login?next=%2Fresearch%2Fen'],
      ['/research/zz/a/b/c/d/e'],
      [
        '/research/api/csp-report',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/csp-report' },
          body: '{"csp-report":{"effective-directive":"trusted-types"}}',
        },
      ],
    ]) {
      const response = await call(path, init);
      const text = `${[...response.headers].join('\n')}\n${await response.text()}`;
      assert.deepEqual(secretLeaks(text), [], path);
    }

    // The report sink through the Worker: accepted reports and the wrong
    // method answer uncached, unindexed and unsniffed.
    const body = '{"csp-report":{"effective-directive":"trusted-types"}}';
    for (const [init, status] of [
      [
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/csp-report',
            'Content-Length': String(body.length),
          },
          body,
        },
        204,
      ],
      [{ method: 'GET' }, 405],
    ]) {
      const response = await call('/research/api/csp-report', init);
      await response.arrayBuffer();
      assert.equal(response.status, status, `csp-report ${init.method}`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      if (status === 405) assert.equal(response.headers.get('allow'), 'POST');
    }

    // Signed-in paths: a Supabase auth cookie and an app-session token make
    // the Worker read the provisioned secrets and call the upstream, which
    // fails; neither the response nor the Worker's output may carry them.
    const ref = new URL(
      SECRET_CANARIES.NEXT_PUBLIC_SUPABASE_URL
    ).hostname.split('.')[0];
    const b64 = (value) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const accessToken = [
      b64({ alg: 'HS256', typ: 'JWT' }),
      b64({
        sub: '11111111-1111-4111-8111-111111111111',
        aud: 'authenticated',
        role: 'authenticated',
        exp,
      }),
      'c2lnbmF0dXJl',
    ].join('.');
    const session = `base64-${b64({
      access_token: accessToken,
      refresh_token: 'refresh-fixture',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: exp,
      user: { id: '11111111-1111-4111-8111-111111111111' },
    })}`;
    const signedIn = {
      Cookie: `sb-${ref}-auth-token=${session}; tuturuuu_app_session=ttr_app_a.b.c`,
    };
    for (const [path, headers] of [
      ['/research', signedIn],
      ['/research/en/internal', signedIn],
      ['/research/en/internal/lumen/home', signedIn],
      ['/research/en/internal', { Authorization: 'Bearer ttr_app_a.b.c' }],
    ]) {
      const response = await call(path, { headers });
      const text = `${[...response.headers].join('\n')}\n${await response.text()}`;
      assert.deepEqual(secretLeaks(text), [], `${path} response`);
    }
    assert.ok(
      outbound.some((line) =>
        line.startsWith(`${SECRET_CANARIES.NEXT_PUBLIC_SUPABASE_URL}/`)
      ),
      'the signed-in paths reach the upstream with the provisioned URL'
    );

    // Same-origin isolation (Security Desk R1). The browser sends every apex
    // cookie to /research; the upstream here accepts the session, and would
    // also hand out a rotated one if it were ever asked to refresh.
    const workspaceId = '00000000-0000-0000-0000-000000000000';
    const user = {
      id: '11111111-1111-4111-8111-111111111111',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'fixture@tuturuuu.com',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      identities: [{ provider: 'email' }],
      app_metadata: {},
      user_metadata: {},
      created_at: '2026-01-01T00:00:00Z',
    };
    const sessionToken = (expiresAt) =>
      [
        b64({ alg: 'HS256', typ: 'JWT' }),
        b64({
          sub: user.id,
          aud: 'authenticated',
          role: 'authenticated',
          exp: expiresAt,
        }),
        'c2lnbmF0dXJl',
      ].join('.');
    const sessionCookie = (expiresAt) => {
      return `sb-${ref}-auth-token=base64-${b64({
        access_token: sessionToken(expiresAt),
        refresh_token: 'withheld-refresh',
        provider_token: 'withheld-provider',
        provider_refresh_token: 'withheld-provider-refresh',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: expiresAt,
        user,
      })}`;
    };
    const foreign =
      '__Host-ttr_session=withheld-handle; finance_filter=withheld-foreign';
    const expiredAuthorization = `Bearer ${sessionToken(exp - 7200)}`;
    let rejectedExpiredToken = false;
    let verified = user;
    upstream = (request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/auth/v1/user') {
        const authorization = request.headers.get('authorization') ?? '';
        const payload = /^Bearer [^.]+\.([^.]+)\.[^.]+$/u.exec(
          authorization
        )?.[1];
        let expiry;
        try {
          expiry = JSON.parse(
            Buffer.from(payload ?? '', 'base64url').toString()
          ).exp;
        } catch {
          expiry = null;
        }
        if (typeof expiry !== 'number' || expiry * 1000 <= Date.now()) {
          if (authorization === expiredAuthorization)
            rejectedExpiredToken = true;
          return Response.json({ code: 'bad_jwt' }, { status: 403 });
        }
        return verified
          ? Response.json(verified)
          : Response.json({ message: 'invalid' }, { status: 401 });
      }
      if (pathname === '/rest/v1/workspace_members')
        return Response.json([{ ws_id: workspaceId }]);
      if (pathname === '/auth/v1/token')
        return Response.json({
          access_token: accessToken,
          refresh_token: 'rotated-refresh',
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: exp,
          user,
        });
      if (pathname === '/rest/v1/workspaces')
        return Response.json([{ id: workspaceId }]);
      if (pathname === '/rest/v1/workspace_secrets')
        return Response.json([{ name: 'research_app', value: 'true' }]);
      return null;
    };
    for (const [label, expiresAt, signsIn] of [
      ['current session', exp, true],
      ['expired session', exp - 7200, false],
    ]) {
      calls.length = 0;
      const response = await call(`/research/en/${workspaceId}`, {
        headers: { Cookie: `${sessionCookie(expiresAt)}; ${foreign}` },
      });
      const text = `${[...response.headers].join('\n')}\n${await response.text()}`;
      const cookies = response.headers.getSetCookie();
      if (signsIn) {
        assert.equal(response.status, 200, label);
        assert.equal(cookies.length, 1, `${label}: ${cookies.join(' | ')}`);
        assert.match(
          cookies[0],
          new RegExp(`^research_last_ws=${workspaceId}; `, 'u')
        );
        assert.match(cookies[0], /; Path=\/research(?:;|$)/u);
        assert.match(cookies[0], /; HttpOnly(?:;|$)/iu);
      } else {
        assert.ok(rejectedExpiredToken, 'auth rejected the expired token');
        assert.ok([302, 303, 307].includes(response.status), label);
        assert.equal(
          new URL(response.headers.get('location'), 'https://tuturuuu.com')
            .pathname,
          '/login',
          label
        );
        assert.ok(!calls.some((line) => line.includes('/rest/v1/')), label);
        assert.deepEqual(cookies, [], `${label} writes no cookie`);
      }
      assert.deepEqual(
        calls.filter((line) => line.includes('/auth/v1/token')),
        [],
        `${label} never refreshes the central session`
      );
      for (const line of [...calls, text])
        assert.doesNotMatch(line, /withheld-|rotated-refresh/u, label);
    }

    // A signed-in mutation must come from this origin, with one session.
    const current = sessionCookie(exp);
    for (const [cookie, origin, status] of [
      [current, 'https://evil.example', 403],
      [`${current}; ${current}`, 'https://tuturuuu.com', 400],
    ]) {
      const response = await call('/research/en/internal', {
        method: 'POST',
        headers: { Cookie: cookie, Origin: origin },
      });
      await response.text();
      assert.equal(response.status, status, origin);
    }
    // Exercise this checkout's gateway against the emitted Worker. The cookie
    // always claims staff. Only the current Auth response may grant access.
    const output = await buildGateway({
      configFile: false,
      logLevel: 'silent',
      build: {
        write: false,
        minify: false,
        lib: {
          entry: fileURLToPath(
            new URL('../../gateway/src/worker.ts', import.meta.url)
          ),
          formats: ['es'],
        },
      },
    });
    const { code } = (Array.isArray(output) ? output[0] : output).output[0];
    const { default: gateway } = await import(
      'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
    );
    const env = {
      PUBLIC_HOST: 'tuturuuu.com',
      GATEWAY_MOUNTED_PATHS: '/research,/research/*',
      RESEARCH_ROUTING_ENABLED: 'true',
      MOUNT_RESEARCH: {
        fetch: (req) =>
          runtime.dispatchFetch(req.url, {
            headers: req.headers,
            redirect: 'manual',
          }),
      },
    };
    for (const [label, actor, headers] of [
      ['anonymous', null, {}],
      [
        'non-staff',
        { ...user, email: 'outsider@example.invalid' },
        { Cookie: current },
      ],
      ['revoked', null, { Cookie: current }],
      ['staff', user, { Cookie: current }],
    ]) {
      verified = actor;
      for (const path of [
        '/research',
        '/research/en/internal',
        '/research/vi/internal/lumen/home',
      ]) {
        calls.length = 0;
        const response = await gateway.fetch(
          new Request('https://tuturuuu.com' + path, { headers }),
          env,
          { waitUntil() {} }
        );
        const body = await response.text();
        const where = label + ' ' + path + ' ' + response.status;
        assert.equal(response.headers.get('x-gateway-cache'), 'MOUNT', where);
        if (label === 'staff') {
          if (path === '/research')
            assert.match(
              response.headers.get('location') ?? '',
              /\/internal/u,
              where
            );
          else assert.equal(response.status, 200, where);
          assert.ok(
            calls.some((line) => line.includes('/rest/v1/workspace_secrets')),
            where
          );
        } else {
          if (label === 'non-staff') assert.equal(response.status, 404, where);
          else {
            assert.ok([302, 303, 307].includes(response.status), where);
            assert.equal(
              new URL(response.headers.get('location'), 'https://tuturuuu.com')
                .pathname,
              '/login',
              where
            );
          }
          assert.deepEqual(response.headers.getSetCookie(), [], where);
          assert.ok(!calls.some((line) => line.includes('/rest/v1/')), where);
          if (label !== 'anonymous')
            assert.ok(
              calls.some((line) => line.includes('/auth/v1/user')),
              where
            );
        }
        assert.deepEqual(secretLeaks(body), [], where);
      }
    }
    for (const host of [
      'research.tuturuuu.com',
      'tuturuuu-research.workers.dev',
    ]) {
      calls.length = 0;
      const response = await runtime.dispatchFetch(
        'https://' + host + '/research/en/internal/lumen/home',
        { headers: { Cookie: current }, redirect: 'manual' }
      );
      assert.equal(response.status, 404);
      await response.text();
      assert.deepEqual(calls, []);
    }
    upstream = null;

    await new Promise((settle) => setTimeout(settle, 250));
    assert.deepEqual(secretLeaks(stdio.join('')), [], 'Worker output');
  }
);
