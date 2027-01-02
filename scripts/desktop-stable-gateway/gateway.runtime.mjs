// Runs the built test Workers of both channels in workerd, with a local bucket and
// files as large as the app:
//   node --test scripts/desktop-stable-gateway/gateway.runtime.mjs
// The bucket is the one of Miniflare. What only R2 itself can show is the work of
// proof.mjs: its lock, its limits and its time.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import * as nightlyBuild from '../desktop-nightly-gateway/build.mjs';
import { connect } from '../desktop-nightly-gateway/connect.mjs';
import { write as tryNightly } from '../desktop-nightly-gateway/proof.mjs';
import * as stableBuild from './build.mjs';
import { liveLists, NIGHTLY, source } from './gateway.fixture.mjs';
import { write as tryStable } from './proof.mjs';

const require = createRequire(
  new URL('../../apps/fleet-status/package.json', import.meta.url)
);
const { convertV4MiniflareOptions, Miniflare } = await import(
  pathToFileURL(require.resolve('miniflare')).href
);
const day = (back) => new Date(Date.now() - back * 86_400_000).toISOString();
const history = {
  ...{ schema: 1, app: 'com.tuturuuu.desktop.nightly' },
  ...{ complete: true, blocked: [] },
  releases: [
    {
      version: '1.1.27030901',
      build: 27030901,
      source: 'e'.repeat(40),
      published: day(1),
    },
    { version: NIGHTLY, build: 27030701, source, published: day(4) },
  ],
};

/** The gateway as it is built, with a sign-in that this test decides. */
const entry = (main) => `
import { gateway } from './${main}';
const history = ${JSON.stringify(history)};
export default {
  fetch: (request, env) => gateway({
    bucket: Object.values(env)[0],
    place: 'test',
    identify: async () => ({
      action: 'withdraw', run: '20', event: 'workflow_dispatch',
      actor: '81307469', tools: '${'c'.repeat(40)}', claims: {},
    }),
    stopped: async () => false,
    readRule: async () => ({ enabled: true, stop: false, blocked: [] }),
    readNightly: async () => history,
  }).fetch(request),
};`;

async function start(build, binding) {
  const folder = await mkdtemp(join(tmpdir(), 'gateway-runtime-'));
  const output = await build.build('test', join(folder, 'new'));
  const at = join(output, 'workers/default');
  const { manifest, compatibilityDate } = JSON.parse(
    await readFile(join(at, 'worker.config.json'), 'utf8')
  );
  const modules = await Promise.all(
    Object.keys(manifest.modules).map(async (path) => ({
      type: 'ESModule',
      path,
      contents: await readFile(join(at, 'bundle', path), 'utf8'),
    }))
  );
  modules.unshift({
    type: 'ESModule',
    path: 'entry.mjs',
    contents: entry(manifest.mainModule),
  });
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      ...{ modules, compatibilityDate, r2Buckets: [binding] },
      ...{ host: '127.0.0.1', telemetry: { enabled: false } },
    })
  );
  const call = connect({
    origin: 'https://gateway.test',
    token: async () => 'token',
    wait: 100,
    // The gateway takes only https, and dispatchFetch keeps the address.
    send: (url, { redirect: _, ...options }) =>
      runtime.dispatchFetch(url, {
        ...options,
        headers: {
          ...options.headers,
          ...(options.body && {
            'content-length': String(Buffer.byteLength(options.body)),
          }),
        },
      }),
  });
  return {
    call,
    bucket: await runtime.getR2Bucket(binding),
    async end() {
      await runtime.dispose();
      await rm(folder, { recursive: true });
    },
  };
}

test('Nightly: all of the proof passes with a real runtime', async () => {
  const world = await start(nightlyBuild, 'NIGHTLY_TEST');
  try {
    await world.bucket.put(
      'current/publication.json',
      JSON.stringify({
        ...{ schema: 1, latest: null, feed: null },
        history: { ...history, releases: [] },
      })
    );
    await tryNightly(world.call, { run: '20' });
  } finally {
    await world.end();
  }
});

test('Stable: all of the proof passes with a real runtime', async () => {
  const world = await start(stableBuild, 'STABLE_TEST');
  try {
    const { feed, latest } = liveLists();
    const { importOnce } = await import('./publication.mjs');
    await world.bucket.put('native/releases.json', feed);
    await world.bucket.put('current/latest.json', latest);
    for (const { name } of Object.values(JSON.parse(latest).files))
      await world.bucket.put(`fixed/1.1.2/${name}`, 'x'.repeat(9));
    const bucket = {
      get: (key) => world.bucket.get(key),
      head: (key) => world.bucket.head(key),
      put: (key, text, { httpMetadata }) =>
        world.bucket.put(key, text, { httpMetadata }),
    };
    const context = { bucket, run: 'by-hand', now: Date.now };
    await importOnce(context, { withdrawn: [] });
    await tryStable(world.call, { history, run: '20' });
  } finally {
    await world.end();
  }
});
