import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import {
  disposeNativeWorker,
  offlineEgressFence,
  recordNativeWorker,
} from '../../../scripts/ci/fixtures/native-worker-receipt.mjs';
import { parleyDeploymentProfile } from './profile.ts';

export const SYNTHETIC_LIVE_SECRET =
  'parley-runtime-fixture-live-secret-0123456789';

async function measureEmittedModules(root, files) {
  let rawBytes = 0;
  let gzipBytes = 0;
  for (const file of files) {
    const info = await stat(file);
    rawBytes += info.size;
    gzipBytes += gzipSync(await readFile(file)).length;
  }
  const mapFiles = (await readdir(root, { recursive: true })).filter((name) =>
    /\.map$/u.test(name)
  );
  return {
    rawBytes,
    gzipBytes,
    moduleCount: files.length,
    mapCount: mapFiles.length,
  };
}

export async function startParleyWorker(t) {
  assert.equal(process.env.CI, 'true');
  const app = fileURLToPath(new URL('../', import.meta.url)).replace(
    /\/$/u,
    ''
  );
  const { configPath, config } = readNativeRuntimeConfig(app);
  const profile = parleyDeploymentProfile(
    process.env.VITE_PARLEY_NATIVE_PROFILE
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
  const moduleFiles = [entry, ...chunks];
  const bundleMetrics = await measureEmittedModules(root, moduleFiles);

  const egress = [];
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      modules: moduleFiles.map((path) => ({ type: 'ESModule', path })),
      modulesRoot: root,
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      bindings: {
        ...config.vars,
        MEET_REALTIME_TOKEN_SECRET: SYNTHETIC_LIVE_SECRET,
        NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.supabase.invalid',
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_only',
        SUPABASE_SECRET_KEY: 'synthetic-server-key',
        TUTURUUU_APP_COORDINATION_SECRET: 'synthetic-coordination-key',
      },
      outboundService: offlineEgressFence(egress),
      serviceBindings: {
        ASSETS: async (request) => {
          const path = new URL(request.url).pathname;
          if (
            !/^\/assets\/[\w.-]+\.(?:css|js)$/u.test(path) &&
            path !== '/meet-live-processor.js' &&
            path !== '/meet-audio-processor.js' &&
            path !== '/robots.txt'
          ) {
            return new Response(null, { status: 404 });
          }
          const bytes = await readFile(resolve(assets, path.slice(1))).catch(
            (error) => {
              if (error.code === 'ENOENT') return null;
              throw error;
            }
          );
          const contentType = path.endsWith('.css')
            ? 'text/css'
            : path.endsWith('.txt')
              ? 'text/plain; charset=utf-8'
              : 'text/javascript';
          return bytes
            ? new Response(bytes, {
                headers: {
                  'Cache-Control': 'public, max-age=0',
                  'Content-Type': contentType,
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
    bundleMetrics,
    egress,
    profile,
    call: (path, host = profile.host, init) =>
      runtime.dispatchFetch(`https://${host}${path}`, {
        redirect: 'manual',
        ...init,
      }),
  };
}
