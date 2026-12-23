// Builds and serves the Lettin Worker on 127.0.0.1:7833 for local browser
// suites (the Mail profile runtime contract). Lettin has no Next dev server.
//
//   node cloudflare/e2e-serve.mjs build
//   node cloudflare/e2e-serve.mjs serve
//
// Fails closed (under the Lettin E2E local-serve admission): the production
// profile is refused; Web and Supabase must be the exact local origins; both
// Supabase keys must be the public local demo keys; the build sees only those
// values plus PATH, HOME and TMPDIR; the Worker runs from a private copy of
// the build with an empty env file, no .dev.vars or .env file and no
// process-env bindings; and its outbound requests reach only the local Web and
// Supabase origins.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import {
  LOCAL_E2E_APP_COORDINATION_SECRET,
  LOCAL_E2E_SUPABASE_PUBLISHABLE_KEY,
  LOCAL_E2E_SUPABASE_SECRET_KEY,
} from '../../web/e2e/helpers/environment.ts';

/** The only port the loopback build's root hosts answer on. */
export const E2E_PORT = 7833;
const APP_ORIGIN = `http://localhost:${E2E_PORT}`;
const WEB_ORIGINS = ['http://127.0.0.1:7803', 'http://localhost:7803'];
const SUPABASE_ORIGINS = ['http://127.0.0.1:8001', 'http://localhost:8001'];

/** Local D1 and R2 state, shared with the `db:migrate:local` script. */
export const PERSIST_DIRECTORY = '.void';

function exactOrigin(name, value, allowed) {
  assert.ok(
    allowed.includes(value),
    `${name} must be one of the local origins ${allowed.join(', ')}`
  );
  return value;
}

function exactDemoKey(name, value, expected) {
  // Never print the value: a wrong one could be a real key.
  assert.ok(value === expected, `${name} must be the local Supabase demo key`);
  return value;
}

/** The per-run random value of the runtime contract, or the public E2E one. */
function coordinationSecret(value) {
  assert.ok(
    value === LOCAL_E2E_APP_COORDINATION_SECRET ||
      /^[0-9a-f]{64}$/u.test(value ?? ''),
    'TUTURUUU_APP_COORDINATION_SECRET must be a local E2E value'
  );
  return value;
}

/** The Worker bindings for a local run, from the suite's environment. */
export function e2eBindings(env) {
  assert.notEqual(
    env.VITE_LETTIN_NATIVE_PROFILE,
    'production',
    'The Lettin E2E server never builds the production profile'
  );
  const web = exactOrigin(
    'INTERNAL_WEB_API_ORIGIN',
    env.INTERNAL_WEB_API_ORIGIN,
    WEB_ORIGINS
  );
  const supabase = exactOrigin(
    'NEXT_PUBLIC_SUPABASE_URL',
    env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_ORIGINS
  );
  const supabaseServer = exactOrigin(
    'SUPABASE_SERVER_URL',
    env.SUPABASE_SERVER_URL ?? supabase,
    SUPABASE_ORIGINS
  );
  return {
    INTERNAL_WEB_API_ORIGIN: web,
    NEXT_PUBLIC_WEB_APP_URL: web,
    WEB_APP_URL: web,
    LETTIN_APP_URL: APP_ORIGIN,
    NEXT_PUBLIC_APP_URL: APP_ORIGIN,
    NEXT_PUBLIC_LETTIN_APP_URL: APP_ORIGIN,
    NEXT_PUBLIC_SUPABASE_URL: supabase,
    SUPABASE_SERVER_URL: supabaseServer,
    SUPABASE_URL: supabaseServer,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: exactDemoKey(
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
      env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      LOCAL_E2E_SUPABASE_PUBLISHABLE_KEY
    ),
    SUPABASE_SECRET_KEY: exactDemoKey(
      'SUPABASE_SECRET_KEY',
      env.SUPABASE_SECRET_KEY,
      LOCAL_E2E_SUPABASE_SECRET_KEY
    ),
    TUTURUUU_APP_COORDINATION_SECRET: coordinationSecret(
      env.TUTURUUU_APP_COORDINATION_SECRET
    ),
    ...(env.TUTURUUU_LETTIN_PROFILE_DIAGNOSTICS === '1' && {
      TUTURUUU_LETTIN_PROFILE_DIAGNOSTICS: '1',
    }),
  };
}

/** The loopback build's environment: explicit local values only. */
export function e2eBuildEnv(env, bindings) {
  return {
    PATH: env.PATH,
    HOME: env.HOME,
    ...(env.TMPDIR && { TMPDIR: env.TMPDIR }),
    VITE_LETTIN_NATIVE_PROFILE: 'staging',
    VITE_LETTIN_E2E_LOOPBACK: '1',
    ...Object.fromEntries(
      Object.entries(bindings).filter(([name]) =>
        name.startsWith('NEXT_PUBLIC_')
      )
    ),
  };
}

/** The Worker's egress: the local Web and Supabase origins, nothing else. */
export function createEgress(bindings, fetchImpl = fetch) {
  const allowed = new Set([
    bindings.INTERNAL_WEB_API_ORIGIN,
    bindings.NEXT_PUBLIC_SUPABASE_URL,
    bindings.SUPABASE_SERVER_URL,
  ]);
  return async function forwardLocalOnly(request) {
    const url = new URL(request.url);
    if (!allowed.has(url.origin)) {
      return new Response('Lettin E2E egress is restricted to local origins', {
        status: 403,
      });
    }
    return fetchImpl(url, {
      method: request.method,
      headers: request.headers,
      body: ['GET', 'HEAD'].includes(request.method)
        ? undefined
        : await request.arrayBuffer(),
      redirect: 'manual',
    });
  };
}

/**
 * The local runtime options: 127.0.0.1:7833 only, no remote bindings, no
 * provider auth, an empty env file, a private registry and local-only egress.
 */
export function e2eWorkerOptions({
  configPath,
  bindings,
  envFile,
  registry,
  persist,
}) {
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
      persist,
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
      outboundService: createEgress(bindings),
    },
  };
}

/** Refuses a directory holding a .dev.vars or .env file. */
export async function assertNoLocalEnvFiles(directory) {
  const found = (await readdir(directory)).filter(
    (name) =>
      /^\.(?:dev\.vars|env)(?:\..*)?$/u.test(name) && !name.endsWith('.example')
  );
  assert.deepEqual(
    found,
    [],
    `Refusing to serve with local env files in ${directory}`
  );
}

async function serve(app, bindings) {
  const { configPath } = readNativeRuntimeConfig(app);
  // Serve a private copy, so no file beside the build can supply bindings.
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'lettin-e2e-')));
  // The runtime's own signal hook may end the process before an async cleanup.
  process.once('exit', () => rmSync(scratch, { recursive: true, force: true }));
  await cp(join(app, 'dist'), join(scratch, 'dist'), {
    recursive: true,
    verbatimSymlinks: true,
  });
  const config = join(scratch, relative(app, configPath));
  await assertNoLocalEnvFiles(dirname(config));
  const envFile = join(scratch, 'empty.env');
  await writeFile(envFile, '', { flag: 'wx', mode: 0o600 });
  const registry = join(scratch, 'registry');
  await mkdir(registry, { mode: 0o700 });
  for (const name of ['CLOUDFLARE_INCLUDE_PROCESS_ENV', 'CLOUDFLARE_ENV'])
    delete process.env[name];
  const require = createRequire(join(app, 'package.json'));
  const worker = await require('wrangler').unstable_startWorker(
    e2eWorkerOptions({
      configPath: config,
      bindings,
      envFile,
      registry,
      persist: join(app, PERSIST_DIRECTORY),
    })
  );
  const stop = () => worker.dispose().finally(() => process.exit(0));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  await worker.ready;
  console.log(`Lettin E2E Worker ready at ${APP_ORIGIN}`);
}

async function main(mode) {
  assert.ok(['build', 'serve'].includes(mode), 'Use build or serve');
  const bindings = e2eBindings(process.env);
  const app = await realpath(fileURLToPath(new URL('../', import.meta.url)));
  await assertNoLocalEnvFiles(app);
  if (mode === 'serve') return serve(app, bindings);
  execFileSync('bun', ['run', 'build'], {
    cwd: app,
    stdio: 'inherit',
    env: e2eBuildEnv(process.env, bindings),
  });
}

if (
  process.argv[1] &&
  (await realpath(process.argv[1]).catch(() => '')) ===
    fileURLToPath(import.meta.url)
) {
  await main(process.argv[2]);
}
