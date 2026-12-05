// Staging runtime qualification uses the same canonical profile as the build.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import {
  mountedPath,
  runtimeExpectationProblems,
  runtimeOutcomeFailure,
} from '../../../scripts/start-bridge-codemod/runtime-outcome.mjs';
import { effectiveWorkerConfig } from '../../../scripts/start-bridge-codemod/worker-config.mjs';

const app = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const require = createRequire(join(app, 'package.json'));
const WORKER = 'tuturuuu-pay-vite-staging';
const PUBLIC_FILES = ['robots.txt'];
// From start-bridge.routes.json `runtime`: a status, or a redirect prefix.
const EXPECTED = {
  '/': { redirect: '/dashboard' },
  '/login': { redirect: 'https://web.tutur3u.com/login' },
  '/dashboard': { redirect: '/login?next=' },
};
// The Worker's mounts: the generated defaults plus the app-owned
// start-bridge.config.ts overrides, exactly as cloudflare/worker.ts spreads
// them (loaded with Node's type stripping).
const DEFAULT_MOUNTS = {
  rootHosts: ['pay.tuturuuu.com'],
  mountHosts: ['tuturuuu.com'],
  basePath: '/pay',
};
const { default: appConfig } = await import(
  pathToFileURL(join(app, 'start-bridge.config.ts')).href
);
const profiles = JSON.parse(
  await readFile(join(app, 'cloudflare/native-profiles.json'), 'utf8')
);
const profile = profiles.staging;
assert.equal(new URL(profile.vars.PAY_APP_URL).host, profile.rootHost);
const MOUNTS = {
  ...DEFAULT_MOUNTS,
  ...appConfig.mounts,
  rootHosts: [profile.rootHost],
};
// The Worker settings the codemod emitted from start-bridge.config.ts `worker`.
const WORKER_CONFIG = {
  workersDev: false,
  compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
};
const APEX = 'tuturuuu.com';
const MOUNTED = (MOUNTS.mountHosts ?? []).some(
  (host) => host.toLowerCase() === APEX
);
const BASE = (MOUNTS.basePath ?? '/pay').replace(/\/+$/u, '');

async function sha256(path) {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

// Run a disposable copy so runtime state can never touch the sealed output.
async function stageArtifact() {
  const { configPath, config } = readNativeRuntimeConfig(app);
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'pay-native-')));
  await cp(join(app, 'dist'), join(scratch, 'dist'), {
    recursive: true,
    verbatimSymlinks: true,
  });
  const envFile = join(scratch, 'synthetic.env');
  await writeFile(envFile, '', { flag: 'wx', mode: 0o600 });
  const registry = join(scratch, 'registry');
  await mkdir(registry, { mode: 0o700 });
  return {
    scratch,
    config,
    envFile,
    registry,
    configPath: join(scratch, relative(app, configPath)),
  };
}

test(
  'emitted pay Worker serves its root, mount and unknown paths',
  {
    timeout: 120000,
  },
  async (t) => {
    assert.equal(
      process.env.CI,
      'true',
      'Run only after the owning CI native build, never as a source-only unit test'
    );
    const source = process.env.CI_SOURCE_SHA;
    assert.match(source ?? '', /^[a-f0-9]{40}$/);
    const staged = await stageArtifact();
    t.after(() => rm(staged.scratch, { recursive: true, force: true }));
    const { config } = staged;
    assert.equal(config.name, WORKER);
    assert.equal(config.name, profile.workerName);
    assert.deepEqual(config.vars, profile.vars);
    assert.equal(config.no_bundle, true);
    assert.equal(config.assets.run_worker_first, true);
    assert.deepEqual(
      effectiveWorkerConfig(appConfig, DEFAULT_MOUNTS),
      WORKER_CONFIG,
      'start-bridge.config.ts changed since the codemod ran: re-run it'
    );
    assert.deepEqual(
      config.compatibility_flags,
      WORKER_CONFIG.compatibilityFlags
    );
    assert.equal(config.workers_dev, WORKER_CONFIG.workersDev);
    assert.equal(config.vars?.TUTURUUU_NOINDEX, '1');
    for (const name of PUBLIC_FILES)
      assert.equal(
        await sha256(join(app, 'dist/client', name)),
        await sha256(join(app, 'public', name)),
        `Public file drift: ${name}`
      );

    // Every outbound request is denied and recorded; nothing leaves the host.
    const egress = [];
    const sdk = require('wrangler');
    const worker = await sdk.unstable_startWorker({
      config: staged.configPath,
      envFiles: [staged.envFile],
      sendMetrics: false,
      bindings: {
        INTERNAL_WEB_API_ORIGIN: {
          type: 'plain_text',
          value: 'https://central.invalid',
        },
        // The shared guard Worker is never reachable from this smoke test.
        ABUSE_GUARD: {
          type: 'fetcher',
          fetcher: async () => new Response(null, { status: 503 }),
        },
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
        registry: staged.registry,
        server: { hostname: '127.0.0.1', port: 0 },
        inferOriginFromRoutes: false,
        routeRequestsByRoutes: false,
        auth: () => {
          throw new Error('Provider auth forbidden in the pay smoke test');
        },
        outboundService: (request) => {
          egress.push(new URL(request.url).origin);
          return new Response('{"error":"denied by the smoke test"}', {
            status: 401,
            headers: { 'content-type': 'application/json' },
          });
        },
      },
    });
    t.after(() => worker.dispose());
    await worker.ready;
    const origin = (await worker.url).origin;
    // Every probe sends a raw Host header (node:http; fetch() drops it), so no
    // dev origin or canonical-host default can turn an apex or unknown-host
    // probe into a canonical-root request.
    const call = (path, host, headers = {}) =>
      new Promise((resolve, reject) => {
        const target = new URL(origin);
        httpRequest(
          {
            host: target.hostname,
            port: target.port,
            path,
            headers: { ...headers, host },
          },
          (response) => {
            const chunks = [];
            response.on('data', (chunk) => chunks.push(chunk));
            response.on('end', () => {
              assert.equal(
                response.headers['strict-transport-security'],
                'max-age=63072000',
                'Every emitted Worker response must enforce HSTS'
              );
              assert.equal(
                response.rawHeaders.filter(
                  (name, index) =>
                    index % 2 === 0 &&
                    name.toLowerCase() === 'strict-transport-security'
                ).length,
                1,
                'Every emitted Worker response must have exactly one HSTS header'
              );
              resolve({
                status: response.statusCode ?? 0,
                location: response.headers.location ?? null,
                runtime: response.headers['x-tuturuuu-runtime'] ?? null,
                setCookies: response.headers['set-cookie'] ?? [],
                body: Buffer.concat(chunks).toString('utf8'),
              });
            });
          }
        )
          .on('error', reject)
          .end();
      });
    const ROOT_HOST = MOUNTS.rootHosts[0];
    const get = (path) => call(path, ROOT_HOST);

    await t.test('build identity is the exact compiled source', async () => {
      // A public deploy-verification endpoint, read anonymously as production
      // smoke does (packages/utils/src/build-info-route.ts).
      const response = await get('/api/build-info');
      assert.notEqual(
        response.status,
        401,
        'app proxy must admit GET /api/build-info (public deploy verification)'
      );
      assert.equal(response.status, 200, `/api/build-info: ${response.status}`);
      const info = JSON.parse(response.body);
      assert.equal(info.appName, 'pay');
      assert.equal(info.commitHash, source);
    });

    await t.test(
      'public pages answer as start-bridge.routes.json expects',
      async () => {
        assert.deepEqual(runtimeExpectationProblems(EXPECTED), []);
        for (const [path, expected] of Object.entries(EXPECTED)) {
          const response = await get(path);
          const failure = runtimeOutcomeFailure({
            path,
            expected,
            ...response,
            origin: `http://${ROOT_HOST}`,
          });
          assert.equal(failure, null, failure ?? '');
        }
      }
    );

    await t.test(
      'every configured root host serves the root page',
      async () => {
        for (const host of MOUNTS.rootHosts) {
          const failure = runtimeOutcomeFailure({
            path: '/',
            expected: EXPECTED['/'],
            ...(await call('/', host)),
            origin: `http://${host}`,
          });
          assert.equal(failure, null, `${host}: ${failure}`);
        }
      }
    );

    if (MOUNTED) {
      await t.test(
        'the apex mount serves every declared page alike',
        async () => {
          for (const [path, expected] of Object.entries(EXPECTED)) {
            const response = await call(mountedPath(BASE, path), APEX);
            const failure = runtimeOutcomeFailure({
              path,
              expected,
              ...response,
              origin: `http://${APEX}`,
              base: BASE,
            });
            assert.equal(failure, null, failure ?? '');
          }
        }
      );
    } else {
      await t.test(
        'a root-only app rejects the apex before any app code runs',
        async () => {
          assert.equal(
            MOUNTS.unknownHost,
            'reject',
            'a root-only app (no tuturuuu.com mount) must set mounts.unknownHost to "reject"'
          );
          const probes = [
            ...new Set(
              Object.keys(EXPECTED).map((path) => mountedPath(BASE, path))
            ),
            '/',
          ].map((path) => [APEX, path]);
          probes.push(['unknown-host.invalid', '/']);
          probes.push([profiles.production.rootHost, '/']);
          for (const [host, path] of probes) {
            const before = egress.length;
            const response = await call(path, host);
            // The bridge's own rejection, not an app page or an app 404.
            assert.equal(
              response.status,
              404,
              `${host}${path}: ${response.status}`
            );
            assert.equal(
              response.body,
              'Not Found',
              `${host}${path}: app content`
            );
            assert.equal(egress.length, before, `${host}${path}: egress`);
          }
        }
      );
    }

    await t.test('every response is tagged as the native runtime', async () => {
      const probes = [
        [ROOT_HOST, '/api/build-info'],
        [ROOT_HOST, '/'],
        [ROOT_HOST, '/__native-smoke-missing__'],
        ...PUBLIC_FILES.map((file) => [ROOT_HOST, `/${file}`]),
        ...(MOUNTED
          ? [
              [APEX, BASE],
              [APEX, `${BASE}/dashboard`],
            ]
          : []),
      ];
      for (const [host, path] of probes) {
        const response = await call(path, host);
        assert.equal(response.runtime, 'native', `${host}${path}`);
      }
    });

    if (MOUNTED) {
      await t.test(
        'the apex mount writes only its own cookies inside its base',
        async () => {
          const response = await call(`${BASE}/vi/dashboard`, APEX, {
            cookie:
              'sb-runtime-auth-token=withheld; tuturuuu_app_session=withheld; NEXT_LOCALE=en',
          });
          assert.equal(response.status, 307, String(response.status));
          assert.equal(
            new URL(response.location ?? '', `https://${APEX}`).pathname,
            `${BASE}/dashboard`
          );
          assert.ok(response.setCookies.length > 0, 'locale cookie expected');
          for (const cookie of response.setCookies) {
            const name = cookie.slice(0, cookie.indexOf('=')).trim();
            assert.equal(name, 'NEXT_LOCALE', `unowned cookie ${name}`);
            assert.match(cookie, new RegExp(`Path=${BASE}(?:;|$)`, 'u'));
            assert.doesNotMatch(cookie, /domain=/iu);
            assert.match(cookie, /Secure/u);
          }
        }
      );
    }

    await t.test('an unknown path is not a server error', async () => {
      const response = await get('/__native-smoke-missing__');
      assert.ok(response.status < 500, String(response.status));
    });

    t.diagnostic(
      `denied egress origins: ${[...new Set(egress)].join(', ') || 'none'}`
    );
  }
);
