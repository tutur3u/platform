import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import { assertRenderedAssets } from '../../../scripts/start-bridge-codemod/html-asset-acceptance.mjs';
import { signAppSession } from '../../../scripts/ci/native-root-browser-core.mjs';
import { startNativeAbuseGuard } from '../../../scripts/ci/fixtures/native-abuse-guard.mjs';
import { assertStaffWorkerResources } from './public-resources.mjs';
import {
  assertHtmlAssetMount,
  assertManifestAssetMount,
} from './asset-mount.mjs';

const app = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(join(app, 'package.json'));

async function startWorker(options) {
  const worker = await require('wrangler').unstable_startWorker({
    ...options,
  });
  return worker;
}
test(
  'emitted staff Worker: access policy, both hosts, CSP and read-only identity',
  { timeout: 120000 },
  async (t) => {
    assert.equal(process.env.CI, 'true', 'Requires an admitted emitted build');
    const source = process.env.CI_SOURCE_SHA;
    assert.match(source ?? '', /^[a-f0-9]{40}$/);
    const { config, configPath } = readNativeRuntimeConfig(app);
    assert.deepEqual(config.vars, { PLATFORM_BUILD_COMMIT_HASH: source });
    assert.equal(config.assets.binding, 'ASSETS');
    assert.equal(config.assets.run_worker_first, true);
    assertStaffWorkerResources(config);
    assert.equal(config.limits.cpu_ms, 50);
    // The shared build manifest is rooted at the host. The Worker applies
    // the request base when serving mounted HTML and assets.
    assert.equal(globalThis.__tuturuuuAppBase, undefined);
    const { default: manifest } = await import(
      pathToFileURL(join(app, 'dist/server/__vite_rsc_assets_manifest.js')).href
    );
    const manifestAssets = [...assertManifestAssetMount(manifest, '')];
    const mountedAssets = manifestAssets.map((path) => `/playground${path}`);
    const scratch = await mkdtemp(join(tmpdir(), 'playground-staff-runtime-'));
    t.after(() => rm(scratch, { recursive: true, force: true }));
    await cp(join(app, 'dist'), join(scratch, 'dist'), {
      recursive: true,
      verbatimSymlinks: true,
    });
    const envFile = join(scratch, 'empty.env');
    await writeFile(envFile, '', { mode: 0o600, flag: 'wx' });
    const registry = join(scratch, 'registry');
    await mkdir(registry, { mode: 0o700 });
    const egress = [];
    const guardBindings = await startNativeAbuseGuard(
      t,
      { unstable_startWorker: startWorker },
      registry,
      { firstBindingDelayMs: 325 }
    );
    const authOrigin = 'https://playground-auth.invalid';
    const syntheticSecret = 'playground-synthetic-coordination-secret';
    const identity = (id) =>
      '00000000-0000-4000-8000-' + String(id).padStart(12, '0');
    const staff = identity(1);
    const outside = identity(2);
    const error = identity(3);
    const session = (actorId) => ({
      cookie:
        'tuturuuu_app_session=' +
        signAppSession({
          targetApp: 'playground',
          actorId,
          secret: syntheticSecret,
        }),
    });
    const launch = (patch = (bindings) => bindings, localRegistry = registry) =>
      startWorker({
        config: join(scratch, relative(app, configPath)),
        envFiles: [envFile],
        sendMetrics: false,
        bindings: patch({
          ...guardBindings,
          TUTURUUU_APP_COORDINATION_SECRET: {
            type: 'secret_text',
            value: syntheticSecret,
          },
          SUPABASE_SECRET_KEY: {
            type: 'secret_text',
            value: 'synthetic-only-admin',
          },
          NEXT_PUBLIC_SUPABASE_URL: { type: 'plain_text', value: authOrigin },
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: {
            type: 'plain_text',
            value: 'sb_publishable_playground_fixture',
          },
        }),
        build: { bundle: false, processEntrypoint: false },
        dev: {
          remote: false,
          watch: false,
          persist: false,
          inspector: false,
          liveReload: false,
          generateTypes: false,
          enableContainers: false,
          registry: localRegistry,
          server: { hostname: '127.0.0.1', port: 0 },
          inferOriginFromRoutes: false,
          routeRequestsByRoutes: false,
          auth: () => {
            throw new Error('Provider access forbidden');
          },
          outboundService: (req) => {
            const url = new URL(req.url);
            egress.push(url.origin + url.pathname);
            if (url.origin !== authOrigin || req.method !== 'GET')
              return new Response(null, { status: 502 });
            const id = url.pathname.match(
              /^\/auth\/v1\/admin\/users\/([a-f0-9-]+)$/u
            )?.[1];
            if (id === error)
              return Response.json({ message: 'unavailable' }, { status: 503 });
            if (id === staff || id === outside) {
              return Response.json({
                id,
                aud: 'authenticated',
                email:
                  id === staff
                    ? 'staff-fixture@tuturuuu.com'
                    : 'outside@example.com',
                email_confirmed_at: '2026-01-01T00:00:00Z',
                identities: [{ provider: 'email' }],
                app_metadata: {},
                user_metadata: {},
              });
            }
            if (
              url.pathname === '/rest/v1/workspace_members' &&
              url.searchParams.get('user_id') === 'eq.' + staff
            )
              return Response.json([{ type: 'MEMBER' }]);
            return new Response(null, { status: 404 });
          },
        },
      });
    const worker = await launch();
    t.after(() => worker.dispose());
    await worker.ready;
    const origin = await worker.url;
    const callAt = (at, path, headers = {}, method = 'GET') =>
      new Promise((resolve, reject) => {
        const req = request(
          {
            hostname: at.hostname,
            port: at.port,
            path,
            method,
            headers: {
              host: 'tuturuuu.com',
              'cf-connecting-ip': '192.0.2.4',
              ...headers,
            },
          },
          (response) => {
            const chunks = [];
            response.on('data', (chunk) => chunks.push(chunk));
            response.on('end', () => {
              try {
                assert.equal(
                  response.headers['strict-transport-security'],
                  'max-age=63072000',
                  `Every emitted Worker response must enforce HSTS: ${path}`
                );
                assert.equal(
                  response.rawHeaders.filter(
                    (name, index) =>
                      index % 2 === 0 &&
                      name.toLowerCase() === 'strict-transport-security'
                  ).length,
                  1,
                  `Every emitted Worker response must have exactly one HSTS header: ${path}`
                );
              } catch (error) {
                reject(error);
                return;
              }
              resolve({
                status: response.statusCode,
                headers: response.headers,
                body: Buffer.concat(chunks).toString('utf8'),
              });
            });
          }
        );
        req.on('error', reject);
        req.end();
      });
    const call = (...args) => callAt(origin, ...args);
    await t.test(
      'a slow first guard read still denies an unverified cookie',
      async () => {
        const before = egress.length;
        const response = await call('/playground', {
          cookie: 'unverified=fixture',
          'cf-connecting-ip': '192.0.2.42',
        });
        assert.equal(response.status, 401);
        assert.equal(egress.length, before);
      }
    );
    await t.test(
      'guard deadline expiry denies staff before identity egress',
      async (context) => {
        const expiryRegistry = join(scratch, 'expiry-registry');
        await mkdir(expiryRegistry, { mode: 0o700 });
        const delayedGuard = await startNativeAbuseGuard(
          context,
          { unstable_startWorker: startWorker },
          expiryRegistry,
          { firstBindingDelayMs: 1000 }
        );
        const delayedWorker = await launch(
          (bindings) => ({ ...bindings, ...delayedGuard }),
          expiryRegistry
        );
        context.after(() => delayedWorker.dispose());
        await delayedWorker.ready;

        const before = egress.length;
        const response = await callAt(
          await delayedWorker.url,
          '/playground',
          session(staff)
        );
        assert.equal(response.status, 503);
        assert.equal(response.body, '');
        assert.equal(response.headers['cache-control'], 'private, no-store');
        assert.equal(egress.length, before);
      }
    );
    for (const [name, headers, expected, lookups] of [
      ['signed-out refused', {}, 401, 0],
      ['non-staff refused', session(outside), 403, 1],
      ['staff served', session(staff), 200, 2],
      ['staff-check error refused', session(error), 403, 1],
    ]) {
      await t.test(name, async () => {
        const before = egress.length;
        const response = await call('/playground', headers);
        assert.equal(response.status, expected);
        assert.equal(response.headers['cache-control'], 'private, no-store');
        assert.match(response.headers['x-robots-tag'] ?? '', /noindex/u);
        assert.equal(response.headers['set-cookie'], undefined);
        assert.equal(egress.length - before, lookups);
        if (expected !== 200) assert.equal(response.body, '');
      });
    }

    for (const suffix of [
      '',
      ...['tasks', 'calendar', 'track', 'finance', 'mail', 'mind'].map(
        (x) => '/demo/' + x
      ),
    ]) {
      const res = await call('/playground' + suffix, session(staff));
      assert.equal(
        res.status,
        200,
        `/playground${suffix} -> ${res.status} ${res.headers.location ?? ''}`
      );
      assert.match(res.headers['content-type'], /text\/html/);
      assert.equal(res.headers['set-cookie'], undefined);
      assert.equal(res.headers['cache-control'], 'private, no-store');
      const csp = res.headers['content-security-policy'];
      assert.match(csp, /script-src 'self' 'nonce-/);
      assert.doesNotMatch(
        csp.match(/script-src[^;]+/)?.[0] ?? '',
        /unsafe-inline|unsafe-eval/
      );
      for (const part of [
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'",
        "worker-src 'none'",
      ])
        assert.ok(csp.includes(part), part);
      assert.ok(
        csp.includes(
          'connect-src http://tuturuuu.com/playground/api/build-info'
        )
      );
      const framing = Array.from(
        csp.matchAll(/(?:^|[;,])\s*frame-ancestors\s+([^;,]+)/g),
        (match) => match[1].trim()
      );
      assert.deepEqual(framing, ["'none'"]);
      assert.equal(res.headers['x-frame-options'], 'DENY');
      t.diagnostic(
        JSON.stringify({
          path: '/playground' + suffix,
          contentSecurityPolicy: csp,
          xFrameOptions: res.headers['x-frame-options'],
        })
      );
      assert.match(res.body, /playground/i);
      const htmlAssets = assertHtmlAssetMount(res.body);
      for (const asset of new Set([...mountedAssets, ...htmlAssets])) {
        const emitted = await call(asset);
        assert.equal(emitted.status, 200, asset);
        assert.ok(emitted.body.length > 0, asset);
      }
    }
    const query = await call('/playground?x=1', session(staff));
    assert.equal(
      query.status,
      200,
      `/playground?x=1 -> ${query.status} ${query.headers.location ?? ''}`
    );
    assert.match(query.headers['content-type'], /text\/html/);
    assert.equal(query.headers['cache-control'], 'private, no-store');
    for (const [path, location] of [
      ['/playground/', 'http://tuturuuu.com/playground'],
      ['/playground/?x=1', 'http://tuturuuu.com/playground?x=1'],
      ['/playground/demo/tasks/', 'http://tuturuuu.com/playground/demo/tasks'],
    ]) {
      const res = await call(path);
      assert.equal(res.status, 301, path);
      assert.equal(res.headers.location, location, path);
      assert.equal(res.headers['cache-control'], 'private, no-store', path);
      assert.equal(res.headers['set-cookie'], undefined, path);
    }
    const legacy = 'playground.tuturuuu.com';
    await t.test(
      'the staff demo serves its HTML and assets on both hosts',
      (t) =>
        assertRenderedAssets(
          t,
          require,
          (path, host) => call(path, { host, ...session(staff) }),
          [
            { host: legacy, path: '/demo/tasks' },
            {
              host: 'tuturuuu.com',
              path: '/playground/demo/tasks',
              base: '/playground',
            },
          ]
        )
    );

    const beforeClosedIngress = egress.length;
    for (const [viewer, headers] of [
      ['signed-out visitor', {}],
      ['non-staff session fixture', session(outside)],
      [
        'untrusted staff claim',
        {
          authorization: 'Bearer synthetic',
          'x-tuturuuu-app-session': 'forged',
          'x-middleware-rewrite':
            'https://tuturuuu.com/api/ai/object-generation',
        },
      ],
    ]) {
      await t.test(`privileged routes reject a ${viewer}`, async () => {
        for (const suffix of [
          '/api/ai/object-generation',
          '/api/ai/tool-calling',
          '/api/unknown',
          '/_serverFn/unknown',
        ]) {
          const res = await call('/playground' + suffix, headers);
          assert.equal(res.status, 404);
          assert.equal(res.headers['set-cookie'], undefined);
        }
      });
    }
    const info = await call('/playground/api/build-info');
    assert.equal(info.status, 200);
    const infoBody = JSON.parse(info.body);
    assert.deepEqual(Object.keys(infoBody).sort(), [
      'appName',
      'builtAt',
      'commit',
      'commitHash',
      'platform',
    ]);
    assert.equal(infoBody.appName, 'playground');
    assert.equal(infoBody.commit, source);
    assert.equal(infoBody.commitHash, source);
    assert.equal(infoBody.platform, 'cloudflare');
    assert.ok(
      Number.isFinite(Date.parse(infoBody.builtAt)),
      `builtAt must be a valid ISO timestamp, got ${infoBody.builtAt}`
    );
    assert.equal(info.headers['cache-control'], 'private, no-store');
    const rootInfo = await call('/api/build-info', { host: legacy });
    assert.equal(rootInfo.status, 200);
    assert.deepEqual(JSON.parse(rootInfo.body), infoBody);
    assert.equal(
      (await call('/playground/api/build-info', {}, 'HEAD')).body,
      ''
    );
    assert.equal(
      (await call('/playground/api/build-info', {}, 'POST')).status,
      405
    );
    for (const path of [
      '/playgroundful',
      '/%70layground',
      '//playground',
      '/api/playground',
    ])
      assert.equal((await call(path)).status, 404, path);
    assert.deepEqual(
      egress.length,
      beforeClosedIngress,
      'Closed routes and the build probe must never contact an upstream'
    );

    await t.test(
      'an expired central session is refused without a refresh',
      async () => {
        const now = Math.floor(Date.now() / 1000);
        const b64 = (value) =>
          Buffer.from(JSON.stringify(value)).toString('base64url');
        const access = [
          b64({ alg: 'HS256' }),
          b64({ sub: staff, exp: now - 60 }),
          'x',
        ].join('.');
        const expired = b64({
          access_token: access,
          token_type: 'bearer',
          expires_at: now - 60,
          refresh_token: 'central-refresh-token',
          user: { id: staff, aud: 'authenticated' },
        });
        const before = egress.length;
        const response = await call('/playground', {
          cookie: 'sb-playground-auth-auth-token=base64-' + expired,
        });
        assert.equal(response.status, 401);
        assert.deepEqual(
          egress.slice(before).filter((url) => url.includes('/auth/v1/token')),
          []
        );
      }
    );

    for (const [name, patch] of [
      ['missing', ({ ABUSE_GUARD_KEY_PEPPER: _, ...rest }) => rest],
      [
        'weak',
        (bindings) => ({
          ...bindings,
          ABUSE_GUARD_KEY_PEPPER: {
            type: 'secret_text',
            value: 'short-pepper',
          },
        }),
      ],
    ])
      await t.test(
        `a ${name} guard pepper fails closed before any read`,
        async () => {
          const closed = await launch(patch);
          t.after(() => closed.dispose());
          await closed.ready;
          const before = egress.length;
          const response = await callAt(
            await closed.url,
            '/playground',
            session(staff)
          );
          assert.equal(response.status, 503);
          assert.equal(response.body, '');
          assert.equal(egress.length, before);
        }
      );

    await t.test(
      'unverified cookie traffic cannot spend a staff budget',
      async () => {
        const staffIp = '203.0.113.9';
        for (let i = 1; i <= 125; i++)
          await call('/playground', {
            cookie: 'spam=' + i,
            'cf-connecting-ip': '198.51.100.' + i,
          });
        for (let i = 1; i <= 20; i++)
          assert.equal(
            (
              await call('/playground', {
                cookie: 'spam=' + i,
                'cf-connecting-ip': staffIp,
              })
            ).status,
            401
          );
        assert.equal(
          (
            await call('/playground', {
              cookie: 'spam=21',
              'cf-connecting-ip': staffIp,
            })
          ).status,
          429
        );
        for (const ip of [staffIp, '203.0.113.10'])
          assert.equal(
            (
              await call('/playground', {
                ...session(staff),
                'cf-connecting-ip': ip,
              })
            ).status,
            200,
            ip
          );
      }
    );
  }
);
