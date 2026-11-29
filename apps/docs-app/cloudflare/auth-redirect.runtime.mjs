import {
  offlineEgressFence,
  recordNativeWorker,
  disposeNativeWorker,
} from '../../../scripts/ci/fixtures/native-worker-receipt.mjs';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { docsAppDeploymentProfile } from './profile.ts';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';

const app = 'docs-app';
const require = createRequire(import.meta.url);
const profile = docsAppDeploymentProfile(
  process.env.VITE_DOCS_APP_NATIVE_PROFILE
);
// The production profile serves the apex mount next to the root host.
const MOUNTED = profile.mountHosts.includes('tuturuuu.com');

test(
  'signed-out unknown paths redirect to login without a server error',
  { timeout: 120000 },
  async (t) => {
    assert.equal(process.env.CI, 'true', 'Run in owning CI after build');
    const { configPath } = readNativeRuntimeConfig(resolve('.'));
    const scratch = await mkdtemp(join(tmpdir(), `${app}-auth-redirect-`));
    t.after(() => rm(scratch, { recursive: true, force: true }));
    const envFile = join(scratch, 'empty.env');
    await writeFile(envFile, '', { mode: 0o600 });
    const registry = join(scratch, 'registry');
    await mkdir(registry);
    const values = {
      NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.supabase.invalid',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_only',
      SUPABASE_SECRET_KEY: 'synthetic-server-key',
      TUTURUUU_APP_COORDINATION_SECRET: 'synthetic-coordination-key',
      INTERNAL_WEB_API_ORIGIN: 'https://central.invalid',
    };
    const sdk = require('wrangler');
    const worker = await sdk.unstable_startWorker({
      config: configPath,
      envFiles: [envFile],
      sendMetrics: false,
      bindings: {
        ...Object.fromEntries(
          Object.entries(values).map(([name, value]) => [
            name,
            { type: 'plain_text', value },
          ])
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
          throw new Error('Provider authentication forbidden');
        },
        outboundService: offlineEgressFence(),
      },
    });
    t.after(() => disposeNativeWorker(worker));
    await worker.ready;
    await recordNativeWorker(worker, resolve('.'));
    const origin = await worker.url;
    const get = (host, path) =>
      new Promise((resolveResponse, reject) => {
        request(
          {
            hostname: origin.hostname,
            port: origin.port,
            path,
            headers: { host },
          },
          (response) => {
            response.resume();
            response.on('end', () =>
              resolveResponse({
                status: response.statusCode,
                location: response.headers.location,
                cookies: response.headers['set-cookie'] ?? [],
              })
            );
          }
        )
          .on('error', reject)
          .end();
      });
    const path = '/vi/acme/handbook/intro/_history?source=a%20b&source=c';
    const destinations = [{ host: profile.host, base: '' }];
    if (MOUNTED) destinations.push({ host: 'tuturuuu.com', base: '/docs' });
    for (const { host, base } of destinations) {
      const answer = await get(host, `${base}${path}`);
      assert.equal(answer.status, 307);
      const login = new URL(answer.location);
      assert.equal(
        login.origin,
        base ? 'https://tuturuuu.com' : profile.webOrigin
      );
      assert.equal(login.pathname, '/login');
      const callback = new URL(login.searchParams.get('returnUrl'));
      assert.equal(callback.hostname, host);
      assert.equal(callback.pathname, `${base}/verify-token`);
      assert.equal(callback.searchParams.get('nextUrl'), path);
      if (base) assert.deepEqual(answer.cookies, []);
    }
    assert.equal((await get('unknown.invalid', '/vi/acme')).status, 404);
  }
);
