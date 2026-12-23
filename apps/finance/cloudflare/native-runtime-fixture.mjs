import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import { startNativeAbuseGuard } from '../../../scripts/ci/fixtures/native-abuse-guard.mjs';
import {
  FINANCE_NATIVE_PROFILE_ENV,
  resolveFinanceNativeProfile,
} from './native-profile.ts';
import profiles from './native-profiles.json' with { type: 'json' };

export { profiles };

export const app = await realpath(
  fileURLToPath(new URL('../', import.meta.url))
);
// The runtime suite qualifies the profile the artifact was built with.
export const profile = resolveFinanceNativeProfile(
  process.env[FINANCE_NATIVE_PROFILE_ENV]
);
export const modes = [{ origin: `https://${profile.rootHost}`, base: '' }];
// Every other profile's root host must be refused by this artifact.
export const foreignOrigins = Object.values(profiles)
  .filter(({ rootHost }) => rootHost !== profile.rootHost)
  .map(({ rootHost }) => `https://${rootHost}`);

export async function financeRuntime(t, options = {}) {
  assert.equal(process.env.CI, 'true', 'Requires an emitted native build');
  const source = process.env.CI_SOURCE_SHA;
  assert.match(source ?? '', /^[a-f0-9]{40}$/);
  const { configPath, config } = readNativeRuntimeConfig(app);
  assert.equal(config.name, profile.workerName);
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.equal(config.no_bundle, true);
  assert.equal(config.assets.run_worker_first, true);
  assert.equal(config.assets.not_found_handling, 'none');
  assert.deepEqual(config.compatibility_flags, [
    'nodejs_compat',
    'global_fetch_strictly_public',
  ]);
  assert.deepEqual(config.vars, profile.vars);
  assert.deepEqual(config.services, [
    {
      binding: 'ABUSE_GUARD',
      service: 'tuturuuu-abuse-guard',
      entrypoint: 'AbuseGuardEntrypoint',
    },
  ]);
  const scratch = await realpath(
    await mkdtemp(join(tmpdir(), 'finance-native-'))
  );
  let worker;
  t.after(async () => {
    try {
      await worker?.dispose();
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
  await cp(join(app, 'dist'), join(scratch, 'dist'), {
    recursive: true,
    verbatimSymlinks: true,
  });
  const envFile = join(scratch, 'synthetic.env');
  await writeFile(envFile, '', { flag: 'wx', mode: 0o600 });
  const registry = join(scratch, 'registry');
  await mkdir(registry, { mode: 0o700 });
  const central = [];
  const unexpected = [];
  const fixtureOrigin = 'https://finance-fixture.invalid';
  const plain = (value) => ({ type: 'plain_text', value });
  const secret = randomBytes(32).toString('hex');
  let operations = 0;
  const operationBudget = options.operationBudget ?? 100;
  const require = createRequire(join(app, 'package.json'));
  const sdk = require('wrangler');
  const guardBindings = await startNativeAbuseGuard(t, sdk, registry);
  worker = await sdk.unstable_startWorker({
    config: join(scratch, relative(app, configPath)),
    envFiles: [envFile],
    sendMetrics: false,
    bindings: {
      ...guardBindings,
      INTERNAL_WEB_API_ORIGIN: plain(fixtureOrigin),
      FINANCE_APP_URL: plain(options.financeOrigin),
      NEXT_PUBLIC_SUPABASE_URL: plain(fixtureOrigin),
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: plain('fixture-public-key'),
      SUPABASE_SECRET_KEY: { type: 'secret_text', value: secret },
      TUTURUUU_APP_COORDINATION_SECRET: { type: 'secret_text', value: secret },
    },
    build: { bundle: false, processEntrypoint: false },
    dev: {
      remote: false,
      origin: { secure: true },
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
        throw new Error('Provider authentication forbidden');
      },
      outboundService: async (request) => {
        const url = new URL(request.url);
        if (
          ++operations <= operationBudget &&
          url.origin === fixtureOrigin &&
          request.method === 'GET' &&
          url.pathname === '/api/workspaces/invitations'
        ) {
          central.push(url.pathname + url.search);
          const headers = new Headers();
          headers.append('Set-Cookie', 'fixture_first=1; Path=/');
          headers.append('Set-Cookie', 'fixture_second=2; Path=/');
          return new Response('reserved Web owner', { status: 202, headers });
        }
        if (operations <= operationBudget && options.fixtureResponse) {
          const response = await options.fixtureResponse(request);
          if (response) return response;
        }
        unexpected.push({ method: request.method, url: request.url });
        return new Response('Unadmitted fixture egress', { status: 599 });
      },
    },
  });
  await worker.ready;
  let requests = 0;
  const listener = new URL((await worker.url).origin);
  const rawFetch = async (url, init = {}) => {
    assert.ok(++requests <= 600, 'Runtime request budget exceeded');
    const input = new Request(url, init);
    assert.ok(
      ['GET', 'HEAD'].includes(input.method),
      'Raw Host probes are public reads'
    );
    assert.ok(
      !input.headers.has('cookie') && !input.headers.has('authorization'),
      'Raw Host probes must be anonymous'
    );
    const target = new URL(input.url);
    const body = Buffer.from(await input.arrayBuffer());
    const headers = Object.fromEntries(input.headers);
    headers.host = target.host;
    return new Promise((resolve, reject) => {
      const request = httpRequest(
        {
          hostname: listener.hostname,
          port: listener.port,
          path: target.pathname + target.search,
          method: input.method,
          headers,
          signal: t.signal,
        },
        (response) => {
          const chunks = [];
          let bytes = 0;
          response.on('error', reject);
          response.on('data', (chunk) => {
            bytes += chunk.length;
            if (bytes > 16 * 1024 * 1024) {
              response.destroy(
                new Error('Runtime response byte budget exceeded')
              );
              return;
            }
            chunks.push(chunk);
          });
          response.on('end', () => {
            const outputHeaders = new Headers();
            for (
              let index = 0;
              index < response.rawHeaders.length;
              index += 2
            ) {
              outputHeaders.append(
                response.rawHeaders[index],
                response.rawHeaders[index + 1]
              );
            }
            const status = response.statusCode ?? 500;
            resolve(
              new Response(
                input.method === 'HEAD' || [204, 205, 304].includes(status)
                  ? null
                  : Buffer.concat(chunks),
                { status, headers: outputHeaders }
              )
            );
          });
        }
      );
      request.on('error', reject);
      request.end(body.length ? body : undefined);
    });
  };
  const fetch = (url, init = {}) => {
    assert.ok(++requests <= 600, 'Runtime request budget exceeded');
    return worker.fetch(url, { redirect: 'manual', signal: t.signal, ...init });
  };
  return { worker, source, fetch, rawFetch, central, unexpected, secret };
}

export async function financeBrowserListener(t, runtime, mode) {
  let origin;
  let count = 0;
  const server = createServer(async (request, response) => {
    try {
      if (++count > 100 || !['GET', 'HEAD'].includes(request.method)) {
        response.writeHead(405).end();
        return;
      }
      const target = new URL(request.url, mode.origin);
      const output = await runtime.fetch(target.href, {
        method: request.method,
      });
      const headers = Object.fromEntries(output.headers);
      delete headers['content-encoding'];
      delete headers['content-length'];
      delete headers['transfer-encoding'];
      const location = output.headers.get('location');
      if (location) {
        const destination = new URL(location, target);
        const owned =
          mode.base === '' ||
          destination.pathname === mode.base ||
          destination.pathname.startsWith(`${mode.base}/`);
        if (destination.origin === mode.origin && owned) {
          headers.location = new URL(
            destination.pathname + destination.search + destination.hash,
            origin
          ).href;
        }
      }
      const cookies = output.headers.getSetCookie();
      if (cookies.length) headers['set-cookie'] = cookies;
      response.writeHead(output.status, headers);
      response.end(Buffer.from(await output.arrayBuffer()));
    } catch {
      response.writeHead(500).end('Fixture transport failed');
    }
  });
  t.after(async () => {
    if (!server.listening) return;
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  return origin;
}
