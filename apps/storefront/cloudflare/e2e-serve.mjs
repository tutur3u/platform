// Serves the staging Storefront Worker on 127.0.0.1:7822 for local E2E
// suites (Inventory's cache E2E). Storefront has no Next dev server: this
// builds the staging profile with the suite's local public values and runs the
// emitted Worker through wrangler's local runtime, as the runtime fixture
// does, with explicit loopback-only bindings.
//
//   node cloudflare/e2e-serve.mjs
//
// Fails closed (under the Storefront E2E local-serve admission): the
// production profile is refused; every bound or built-in origin must be an
// http loopback origin; both Supabase keys must match the pinned local demo
// fixture digests; the build sees only those values plus PATH, HOME and
// TMPDIR; the Worker runs from a private copy of the build with an empty env
// file, no .dev.vars or .env file and no process-env bindings; and its
// outbound requests reach only the configured loopback origins, everything
// else is refused.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';

/** The only port the staging build's loopback root hosts answer on. */
export const E2E_PORT = 7822;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Exact SHA-256 digests of the local Supabase stack's public demo keys
 * (`apps/web/e2e/helpers/environment.ts`). Pinning the full values rejects
 * both real project keys and forged unsigned JWTs carrying `iss: supabase-demo`.
 */
export const APPROVED_LOCAL_DEMO_SECRET_KEY_SHA256 =
  '70541e07fd4f900b66e289f5be55c85f9bef1def4924a5b0c518c45ea1688c12';
export const APPROVED_LOCAL_DEMO_PUBLISHABLE_KEY_SHA256 =
  'bf1725a8f98bea37e88618702e725ba84bd8acdb2647c5e0ed638bfd685791cf';

export function loopbackOrigin(name, value) {
  assert.ok(value, `${name} is required for the Storefront E2E server`);
  const url = new URL(value);
  assert.ok(
    url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname),
    `${name} must be an http loopback origin for the Storefront E2E server`
  );
  return url.origin;
}

/**
 * Accepts only the exact pinned local Supabase stack demo key, verified by
 * full SHA-256 digest rather than an unsigned JWT claim.
 */
export function assertLocalDemoKey(
  name,
  value,
  expectedSha256 = APPROVED_LOCAL_DEMO_SECRET_KEY_SHA256
) {
  assert.ok(
    typeof value === 'string' && value.length > 0,
    `${name} is required`
  );
  const actual = createHash('sha256').update(value, 'utf8').digest();
  const expected = Buffer.from(expectedSha256, 'hex');
  assert.ok(
    actual.length === expected.length && timingSafeEqual(actual, expected),
    `${name} must be the approved local Supabase demo key`
  );
}

/** The Worker bindings for a local E2E run, from the suite's environment. */
export function e2eBindings(env) {
  assert.notEqual(
    env.VITE_STOREFRONT_NATIVE_PROFILE,
    'production',
    'The Storefront E2E server never builds the production profile'
  );
  const inventory = loopbackOrigin(
    'INVENTORY_APP_URL',
    env.INVENTORY_APP_URL ?? env.NEXT_PUBLIC_INVENTORY_APP_URL
  );
  loopbackOrigin('NEXT_PUBLIC_SUPABASE_URL', env.NEXT_PUBLIC_SUPABASE_URL);
  const supabaseServer = loopbackOrigin(
    'SUPABASE_SERVER_URL',
    env.SUPABASE_SERVER_URL ?? env.NEXT_PUBLIC_SUPABASE_URL
  );
  assertLocalDemoKey(
    'SUPABASE_SECRET_KEY',
    env.SUPABASE_SECRET_KEY,
    APPROVED_LOCAL_DEMO_SECRET_KEY_SHA256
  );
  assertLocalDemoKey(
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    APPROVED_LOCAL_DEMO_PUBLISHABLE_KEY_SHA256
  );
  return {
    INVENTORY_APP_URL: inventory,
    NEXT_PUBLIC_INVENTORY_APP_URL: inventory,
    // No Web runs in this suite; Web-owned API calls fail closed locally.
    INTERNAL_WEB_API_ORIGIN: loopbackOrigin(
      'INTERNAL_WEB_API_ORIGIN',
      env.INTERNAL_WEB_API_ORIGIN ?? 'http://localhost:7803'
    ),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: env.SUPABASE_SECRET_KEY,
    SUPABASE_SERVER_URL: supabaseServer,
    TUTURUUU_APP_COORDINATION_SECRET: 'storefront-e2e-local',
  };
}

/** Exact set of configured loopback origins the Worker may egress to. */
export function allowedEgressOrigins(env, bindings) {
  const origins = [
    bindings.INVENTORY_APP_URL,
    bindings.SUPABASE_SERVER_URL,
    bindings.INTERNAL_WEB_API_ORIGIN,
    env.NEXT_PUBLIC_SUPABASE_URL,
  ].filter(Boolean);
  return new Set(
    origins.map((origin) => loopbackOrigin('allowed egress origin', origin))
  );
}

/** The staging build's environment: explicit loopback values only. */
export function e2eBuildEnv(env, bindings) {
  const origin = `http://localhost:${E2E_PORT}`;
  return {
    PATH: env.PATH,
    HOME: env.HOME,
    ...(env.TMPDIR && { TMPDIR: env.TMPDIR }),
    VITE_STOREFRONT_NATIVE_PROFILE: 'staging',
    NEXT_PUBLIC_APP_URL: origin,
    NEXT_PUBLIC_STOREFRONT_APP_URL: origin,
    NEXT_PUBLIC_WEB_APP_URL: bindings.INTERNAL_WEB_API_ORIGIN,
    NEXT_PUBLIC_INVENTORY_APP_URL: bindings.INVENTORY_APP_URL,
    NEXT_PUBLIC_SUPABASE_URL: loopbackOrigin(
      'NEXT_PUBLIC_SUPABASE_URL',
      env.NEXT_PUBLIC_SUPABASE_URL
    ),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      bindings.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  };
}

/**
 * The Worker's egress: only exact configured http loopback origins pass
 * through; every other host, scheme or loopback port is refused with 403.
 */
export function createAllowedEgress(allowedOrigins, fetchImpl = fetch) {
  const pinned = new Set(
    [...allowedOrigins].map((origin) =>
      loopbackOrigin('allowed egress origin', origin)
    )
  );
  return async function forwardAllowedLoopbackOnly(request) {
    const url = new URL(request.url);
    if (
      url.protocol !== 'http:' ||
      !LOOPBACK_HOSTS.has(url.hostname) ||
      !pinned.has(url.origin)
    ) {
      return new Response(
        'Storefront E2E egress is restricted to configured loopback origins',
        {
          status: 403,
        }
      );
    }
    const body =
      request.method === 'GET' || request.method === 'HEAD'
        ? undefined
        : await request.arrayBuffer();
    return fetchImpl(url, {
      method: request.method,
      headers: request.headers,
      body,
      redirect: 'manual',
    });
  };
}

/** Files and variables the local runtime would read extra bindings from. */
const LOCAL_ENV_FILE = /^\.(?:dev\.vars|env)(?:\..*)?$/u;
const RUNNER_BINDING_ENV = ['CLOUDFLARE_INCLUDE_PROCESS_ENV', 'CLOUDFLARE_ENV'];

/**
 * The local runtime options: 127.0.0.1:7822 only, no remote bindings, no
 * provider auth, an empty env file, a private registry, and configured-origin
 * loopback-only egress. Pure, so the tests pin every option condition (a)
 * depends on.
 */
export function e2eWorkerOptions({
  configPath,
  bindings,
  envFile,
  registry,
  allowedOrigins,
  outboundService,
}) {
  const allowed =
    allowedOrigins ??
    allowedEgressOrigins(
      { NEXT_PUBLIC_SUPABASE_URL: bindings.SUPABASE_SERVER_URL },
      bindings
    );
  return {
    config: configPath,
    envFiles: [envFile],
    sendMetrics: false,
    bindings: Object.fromEntries(
      Object.entries(bindings).map(([key, value]) => [
        key,
        { type: 'plain_text', value },
      ])
    ),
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
      server: { hostname: '127.0.0.1', port: E2E_PORT },
      inferOriginFromRoutes: false,
      routeRequestsByRoutes: false,
      auth() {
        throw new Error('Provider authentication is forbidden');
      },
      outboundService: outboundService ?? createAllowedEgress(allowed),
    },
  };
}

/** Refuses a directory holding a .dev.vars or .env file. */
export async function assertNoLocalEnvFiles(directory) {
  const found = (await readdir(directory)).filter(
    (name) => LOCAL_ENV_FILE.test(name) && !name.endsWith('.example')
  );
  assert.deepEqual(
    found,
    [],
    `Refusing to serve with local env files in ${directory}`
  );
}

async function main() {
  assert.equal(
    Number(process.env.PORT ?? E2E_PORT),
    E2E_PORT,
    `The Storefront E2E server listens on ${E2E_PORT} only`
  );
  const bindings = e2eBindings(process.env);
  const allowedOrigins = allowedEgressOrigins(process.env, bindings);
  const app = await realpath(fileURLToPath(new URL('../', import.meta.url)));
  // bun loads .env files from the working directory into the build, so refuse
  // them here too, before anything can reach the client bundle.
  await assertNoLocalEnvFiles(app);
  execFileSync('bun', ['run', 'build'], {
    cwd: app,
    stdio: 'inherit',
    env: e2eBuildEnv(process.env, bindings),
  });
  const { configPath } = readNativeRuntimeConfig(app);
  // Serve a private copy of the emitted Worker, as the runtime fixture does,
  // so no file beside the app's own build can supply bindings.
  const scratch = await realpath(
    await mkdtemp(join(tmpdir(), 'storefront-e2e-'))
  );
  let running;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    try {
      await running?.dispose();
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  };
  const exit = async () => {
    await stop();
    process.exit(0);
  };
  process.once('SIGINT', exit);
  process.once('SIGTERM', exit);
  try {
    await cp(join(app, 'dist'), join(scratch, 'dist'), {
      recursive: true,
      verbatimSymlinks: true,
    });
    const scratchConfig = join(scratch, relative(app, configPath));
    await assertNoLocalEnvFiles(dirname(scratchConfig));
    const envFile = join(scratch, 'empty.env');
    await writeFile(envFile, '', { flag: 'wx', mode: 0o600 });
    const registry = join(scratch, 'registry');
    await mkdir(registry, { mode: 0o700 });
    for (const name of RUNNER_BINDING_ENV) delete process.env[name];
    const require = createRequire(join(app, 'package.json'));
    const worker = await require('wrangler').unstable_startWorker({
      ...e2eWorkerOptions({
        configPath: scratchConfig,
        bindings,
        envFile,
        registry,
        allowedOrigins,
      }),
    });
    running = worker;
    await worker.ready;
  } catch (error) {
    await stop();
    throw error;
  }
  console.log(`Storefront E2E Worker ready at http://localhost:${E2E_PORT}`);
}

if (
  process.argv[1] &&
  (await realpath(process.argv[1]).catch(() => '')) ===
    fileURLToPath(import.meta.url)
) {
  await main();
}
