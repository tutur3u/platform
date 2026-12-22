import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import { assertServerArtifact } from './server-artifact-scan.mjs';
import { assertMiraRedirect, MIRA_HOME } from './mira-redirect.mjs';

const app = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const require = createRequire(join(app, 'package.json'));
const ROOT_HOST = 'rewise.tuturuuu.com';
const APEX_HOST = 'tuturuuu.com';
const production = process.env.VITE_REWISE_NATIVE_PROFILE === 'production';
// Every Rewise page answers 308 to Mira on Web (src/proxy.ts); a supported
// path locale and the allow-listed query (utm_* and ref) carry over, and every
// path lands on Mira's home. Auth handoff pages forward no query at all.
const EXPECTED = {
  '/': MIRA_HOME,
  '/?utm_source=smoke&smoke=return': `${MIRA_HOME}?utm_source=smoke`,
  '/ws-1/c/chat-1?token=t&ref=smoke&sig=s': `${MIRA_HOME}?ref=smoke`,
  '/login': MIRA_HOME,
  '/verify-token?nextUrl=%2F': MIRA_HOME,
  '/auth/confirm?token_hash=abc&utm_source=mail': MIRA_HOME,
  '/vi/%61uth/confirm?ref=x': 'https://tuturuuu.com/vi/mira',
  '/?utm_source=mail;token=secret': MIRA_HOME,
  '/verify-token?token=t&utm_source=smoke': MIRA_HOME,
  '/ws-1/c/chat-1': MIRA_HOME,
  '/vi': 'https://tuturuuu.com/vi/mira',
  '/vi/ws-1/c/chat-1': 'https://tuturuuu.com/vi/mira',
  // The generated gate's notFound probe: the proxy redirects an unknown path
  // before the router can answer 404.
  '/__native-smoke-missing__': MIRA_HOME,
};
const HOSTILE_HOST = 'evil.example';
const SYNTHETIC_SECRETS = {
  ABUSE_GUARD: {},
  ABUSE_GUARD_KEY_PEPPER: 'synthetic-smoke-only',
  ABUSE_GUARD_FAMILIES: 'proxy',
  NEXT_PUBLIC_SUPABASE_URL: 'https://rewise-smoke.supabase.invalid',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_rewise_smoke',
  SUPABASE_SECRET_KEY: 'synthetic-smoke-only',
  TUTURUUU_APP_COORDINATION_SECRET: 'synthetic-smoke-only',
  ENCRYPTION_MASTER_KEY: 'synthetic-smoke-only',
};

function assertUncacheableWithoutCookies({ headers }, path) {
  assert.match(headers['cache-control'] ?? '', /\bno-store\b/u, path);
  assert.equal(headers['set-cookie'], undefined, `${path}: Set-Cookie`);
}

async function startWorker(t, secrets) {
  const { configPath } = readNativeRuntimeConfig(app);
  const scratch = await realpath(
    await mkdtemp(join(tmpdir(), 'rewise-smoke-'))
  );
  t.after(() => rm(scratch, { recursive: true, force: true }));
  await cp(join(app, 'dist'), join(scratch, 'dist'), {
    recursive: true,
    verbatimSymlinks: true,
  });
  const envFile = join(scratch, 'synthetic.env');
  await writeFile(envFile, '', { flag: 'wx', mode: 0o600 });
  const registry = join(scratch, 'registry');
  await mkdir(registry, { mode: 0o700 });
  const worker = await require('wrangler').unstable_startWorker({
    config: join(scratch, relative(app, configPath)),
    envFiles: [envFile],
    sendMetrics: false,
    bindings: {
      INTERNAL_WEB_API_ORIGIN: {
        type: 'plain_text',
        value: 'https://central.invalid',
      },
      ...Object.fromEntries(
        Object.entries(secrets).flatMap(([name, value]) =>
          name === 'ABUSE_GUARD'
            ? [
                [
                  name,
                  {
                    type: 'fetcher',
                    fetcher: async () =>
                      new Response('{"error":"guard_unavailable"}', {
                        status: 503,
                        headers: { 'content-type': 'application/json' },
                      }),
                  },
                ],
              ]
            : [[name, { type: 'plain_text', value }]]
        )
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
      server: { hostname: '127.0.0.1', port: 0 },
      inferOriginFromRoutes: false,
      routeRequestsByRoutes: false,
      auth: () => {
        throw new Error('Provider auth forbidden in the smoke test');
      },
      outboundService: () =>
        new Response('{"error":"denied by the smoke test"}', {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
    },
  });
  t.after(() => worker.dispose());
  await worker.ready;
  return async (path, host = ROOT_HOST, headers = {}) => {
    // The local Worker fetch carries the HTTPS URL through the fixture.
    const response = await worker.fetch(`https://${host}${path}`, {
      headers,
      redirect: 'manual',
    });
    return {
      status: response.status,
      location: response.headers.get('location') ?? '',
      headers: Object.fromEntries(response.headers),
      body: await response.text(),
    };
  };
}

test('the emitted config exposes no default Cloudflare hostname', () => {
  const { config } = readNativeRuntimeConfig(app);
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.routes ?? [], []);
});

test('the emitted server has no development defaults', async () => {
  await assertServerArtifact(join(app, 'dist/server'));
});

test(
  'signed-out requests answer as production does',
  {
    timeout: 120000,
  },
  async (t) => {
    const call = await startWorker(t, SYNTHETIC_SECRETS);
    // No page renders, so there is no HTML document whose resources to check.
    for (const [path, location] of Object.entries(EXPECTED)) {
      const response = await call(path);
      assertMiraRedirect(response, location);
      assertUncacheableWithoutCookies(response, path);
    }
    // Without a path locale, a supported language preference picks Mira's
    // locale and the response varies on it.
    const preferred = await call('/', ROOT_HOST, {
      'accept-language': 'vi-VN,vi;q=0.9',
    });
    assertMiraRedirect(preferred, 'https://tuturuuu.com/vi/mira');
    assert.match(preferred.headers.vary ?? '', /accept-language/iu);
    assert.equal((await call('/', 'unknown.example')).status, 404);
    assert.equal((await call('/', APEX_HOST)).status, 404);
    const mountedPath = '/rewise?utm_source=smoke&smoke=return';
    const mounted = await call(mountedPath, APEX_HOST);
    if (production) {
      assertMiraRedirect(mounted, `${MIRA_HOME}?utm_source=smoke`);
      assertUncacheableWithoutCookies(mounted, mountedPath);
    } else {
      assert.equal(mounted.status, 404);
    }
  }
);

test(
  'a client-sent forwarded host never reaches the Mira redirect',
  {
    timeout: 120000,
  },
  async (t) => {
    const call = await startWorker(t, SYNTHETIC_SECRETS);
    // Cloudflare forwards a client-sent X-Forwarded-Host unchanged.
    for (const headers of [
      { 'x-forwarded-host': HOSTILE_HOST },
      { 'x-forwarded-host': HOSTILE_HOST, 'x-forwarded-proto': 'https' },
      { 'x-forwarded-host': `${HOSTILE_HOST}, ${ROOT_HOST}` },
    ]) {
      const response = await call('/', ROOT_HOST, headers);
      assertMiraRedirect(response);
      assert.ok(!response.location.includes(HOSTILE_HOST), response.location);
      assertUncacheableWithoutCookies(response, '/');
    }
    // A hostile Host is not a configured host: the bridge rejects it.
    const hostile = await call('/', HOSTILE_HOST, {
      'x-forwarded-host': ROOT_HOST,
    });
    assert.equal(hostile.status, 404);
    assert.equal(hostile.location, '');
  }
);

test(
  'a Worker missing a required secret refuses to serve',
  {
    timeout: 120000,
  },
  async (t) => {
    const { SUPABASE_SECRET_KEY: _omitted, ...secrets } = SYNTHETIC_SECRETS;
    const call = await startWorker(t, secrets);
    assert.equal((await call('/')).status, 500);
  }
);
