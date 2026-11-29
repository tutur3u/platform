// Emitted-Worker acceptance for both Docs deployment profiles.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import {
  mountedPath,
  resolveRuntimeProbes,
  runtimeExpectationProblems,
  runtimeOutcomeFailure,
} from '../../../scripts/start-bridge-codemod/runtime-outcome.mjs';
import { effectiveWorkerConfig } from '../../../scripts/start-bridge-codemod/worker-config.mjs';

const app = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const require = createRequire(join(app, 'package.json'));
const { docsAppDeploymentProfile } = await import(
  pathToFileURL(join(app, 'cloudflare/profile.ts')).href
);
const profile = docsAppDeploymentProfile(
  process.env.VITE_DOCS_APP_NATIVE_PROFILE
);
const WORKER = profile.worker;
const PUBLIC_FILES = [];
const config = JSON.parse(
  await readFile(join(app, 'start-bridge.routes.json'), 'utf8')
);
const stagingWebOrigin = docsAppDeploymentProfile('staging').webOrigin;
const EXPECTED = Object.fromEntries(
  Object.entries(config.runtime).map(([path, outcome]) => [
    path,
    typeof outcome === 'number'
      ? outcome
      : {
          redirect: outcome.redirect.replace(
            stagingWebOrigin,
            profile.webOrigin
          ),
        },
  ])
);
const { probes: POLICY_PROBES, problems } = resolveRuntimeProbes(
  config.runtimeProbes,
  {
    expectations: EXPECTED,
    hasBuildInfo: true,
    fixtureExists: (file) => existsSync(join(app, file)),
  }
);
assert.deepEqual(problems, []);
const { default: appConfig } = await import(
  pathToFileURL(join(app, 'start-bridge.config.ts')).href
);
const MOUNTS = appConfig.mounts;
// The Worker settings the codemod emitted from start-bridge.config.ts `worker`.
const WORKER_CONFIG = {
  workersDev: false,
  compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
};
const APEX = 'tuturuuu.com';
const MOUNTED = (MOUNTS.mountHosts ?? []).some(
  (host) => host.toLowerCase() === APEX
);
const BASE = (MOUNTS.basePath ?? '/docs').replace(/\/+$/u, '');

async function sha256(path) {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

// Run a disposable copy so runtime state can never touch the sealed output.
async function stageArtifact() {
  const { configPath, config } = readNativeRuntimeConfig(app);
  const scratch = await realpath(
    await mkdtemp(join(tmpdir(), 'docs-app-native-'))
  );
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
  'emitted docs-app Worker serves its root, mount and unknown paths',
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
        TUTURUUU_WEB_API_HOSTS: {
          type: 'plain_text',
          value: 'central.invalid',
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
          throw new Error('Provider auth forbidden in the docs-app smoke test');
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
    // Raw Host headers preserve apex, root and unknown-host probes.
    const call = (path, host) =>
      new Promise((resolve, reject) => {
        const target = new URL(origin);
        httpRequest(
          { host: target.hostname, port: target.port, path, headers: { host } },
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
                headers: response.headers,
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
      const response = await get('/api/build-info');
      assert.notEqual(
        response.status,
        401,
        'app proxy must admit GET /api/build-info (public deploy verification)'
      );
      assert.equal(response.status, 200, `/api/build-info: ${response.status}`);
      const info = JSON.parse(response.body);
      assert.equal(info.appName, 'docs-app');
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
            const absolute =
              typeof expected === 'object' &&
              expected.redirect.startsWith('https://');
            // The local proxy rewrites the scheme of primary-host redirects.
            const failure = runtimeOutcomeFailure({
              path,
              expected: absolute
                ? { redirect: expected.redirect.replace(/^https:/u, 'http:') }
                : expected,
              ...response,
              origin: `http://${APEX}`,
              base: BASE,
            });
            assert.equal(failure, null, failure ?? '');
            if (absolute) {
              const target = new URL(response.location, `http://${APEX}`);
              const want = new URL(expected.redirect);
              assert.equal(target.host, want.host, response.location);
              assert.equal(target.pathname, want.pathname, response.location);
              const returnUrl = target.searchParams.get('returnUrl') ?? '';
              assert.ok(
                returnUrl.startsWith(`https://${APEX}${BASE}/`),
                `${path}: returnUrl ${returnUrl} is not under https://${APEX}${BASE}/`
              );
            }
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
          for (const [host, path] of probes) {
            const before = egress.length;
            const response = await call(path, host);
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

    await t.test('an unknown path is not a server error', async () => {
      const response = await get('/__native-smoke-missing__');
      assert.ok(response.status < 500, String(response.status));
    });

    await t.test(
      'the response policy covers a rendered page, an API response and a 404',
      async () => {
        // Real responses only: a redirect or an error never stands in for a page.
        let executed = 0;
        for (const probe of POLICY_PROBES) {
          if (probe.skip) {
            t.diagnostic(
              `policy probe ${probe.kind} skipped (${probe.fixture ?? 'no fixture'}): ${probe.skip}`
            );
            continue;
          }
          executed += 1;
          const { status, headers, body } = await get(probe.path);
          const type = headers['content-type'] ?? '';
          const where = `${probe.kind} ${probe.path} (${status} ${type})`;
          if (probe.kind === 'api') {
            assert.equal(status, probe.anonymousStatus ?? 200, where);
            if (probe.anonymousStatus === 401) {
              assert.match(probe.fixture, FIXTURE, where);
              assert.notEqual(probe.fixture, RUNTIME_GATE, where);
              assert.ok(existsSync(join(app, probe.fixture)), where);
            }
            assert.match(type, /application\/json/u, where);
            assert.doesNotThrow(() => JSON.parse(body), where);
          } else {
            assert.equal(status, probe.kind === 'page' ? 200 : 404, where);
            assert.match(type, /text\/html/u, where);
            assert.match(body, /<html[\s>]/iu, `${where}: an HTML document`);
          }
          assert.match(
            headers['cache-control'] ?? '',
            /\bno-store\b/u,
            `${where}: Cache-Control no-store`
          );
          assert.ok(headers['x-robots-tag'], `${where}: X-Robots-Tag`);
          assert.equal(
            headers['x-frame-options'],
            'DENY',
            `${where}: X-Frame-Options`
          );
          assert.match(
            headers['content-security-policy'] ?? '',
            /frame-ancestors 'none'/u,
            `${where}: CSP frame-ancestors`
          );
        }
        assert.ok(executed > 0, 'no response-policy probe ran');
      }
    );

    t.diagnostic(
      `denied egress origins: ${[...new Set(egress)].join(', ') || 'none'}`
    );
  }
);
