import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import {
  disposeNativeWorker,
  offlineEgressFence,
  recordNativeWorker,
} from '../../../scripts/ci/fixtures/native-worker-receipt.mjs';
import { docsAppDeploymentProfile } from './profile.ts';

export async function startDocsWorker(t) {
  assert.equal(process.env.CI, 'true');
  const app = fileURLToPath(new URL('../', import.meta.url)).replace(
    /\/$/u,
    ''
  );
  const { configPath, config } = readNativeRuntimeConfig(app);
  const profile = docsAppDeploymentProfile(
    process.env.VITE_DOCS_APP_NATIVE_PROFILE
  );
  assert.equal(config.name, profile.worker);
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.routes ?? [], []);
  assert.equal(config.assets.binding, 'ASSETS');
  assert.equal(config.assets.run_worker_first, true);
  assert.equal(config.assets.not_found_handling, 'none');

  const root = dirname(configPath);
  const assets = resolve(root, config.assets.directory);
  const entry = resolve(root, config.main);
  const chunks = (await readdir(root, { recursive: true }))
    .filter((name) => /\.m?js$/u.test(name))
    .map((name) => resolve(root, name))
    .filter((path) => path !== entry)
    .sort();
  const egress = [];
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      modules: [entry, ...chunks].map((path) => ({ type: 'ESModule', path })),
      modulesRoot: root,
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      bindings: {
        ...config.vars,
        NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.supabase.invalid',
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_only',
        SUPABASE_SECRET_KEY: 'synthetic-server-key',
        TUTURUUU_APP_COORDINATION_SECRET: 'synthetic-coordination-key',
      },
      outboundService: offlineEgressFence(egress),
      serviceBindings: {
        ASSETS: async (request) => {
          const path = new URL(request.url).pathname;
          if (!/^\/assets\/[\w.-]+\.(?:css|js)$/u.test(path)) {
            return new Response(null, { status: 404 });
          }
          const bytes = await readFile(resolve(assets, path.slice(1))).catch(
            (error) => {
              if (error.code === 'ENOENT') return null;
              throw error;
            }
          );
          return bytes
            ? new Response(bytes, {
                headers: {
                  'Cache-Control': 'public, max-age=0',
                  'Content-Type': path.endsWith('.css')
                    ? 'text/css'
                    : 'text/javascript',
                },
              })
            : new Response(null, { status: 404 });
        },
      },
    })
  );
  const worker = { url: runtime.ready, dispose: () => runtime.dispose() };
  t.after(() => disposeNativeWorker(worker));
  await runtime.ready;
  await recordNativeWorker(worker, app);
  return {
    assets,
    egress,
    profile,
    call: (path, host = profile.host, init) =>
      runtime.dispatchFetch(`https://${host}${path}`, {
        redirect: 'manual',
        ...init,
      }),
  };
}
