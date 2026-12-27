import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  applyBuildStamp,
  BUILD_STAMP_HEADER,
  STAMP_MODULE,
  stampModuleSource,
  VERSION_BINDING,
} from './serving-worker-stamp.mjs';

const SHA = 'c'.repeat(40);
const WORKER = 'tuturuuu-roadmap';
const VERSION = '22222222-2222-4222-8222-222222222222';
const STAMP = `${WORKER}@${VERSION}`;
const metadata = { [VERSION_BINDING]: { id: VERSION, tag: '' } };

/** Import the generated stamp module over an entry module's source. */
async function stampedEntry(entrySource) {
  const dir = mkdtempSync(join(tmpdir(), 'serving-worker-stamp-'));
  try {
    writeFileSync(join(dir, 'index.js'), entrySource);
    writeFileSync(
      join(dir, STAMP_MODULE),
      stampModuleSource('index.js', WORKER, SHA)
    );
    return await import(pathToFileURL(join(dir, STAMP_MODULE)).href);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('an object handler stamps every response and keeps its other exports', async () => {
  const module = await stampedEntry(`
    export class LiveObject {}
    export default {
      marker: 'kept',
      async fetch(request, env) {
        // Like an ASSETS response: headers the handler cannot change.
        const response = await env.ASSETS.fetch(request);
        return response;
      },
      async scheduled() { return 'scheduled'; },
    };
  `);
  assert.equal(typeof module.LiveObject, 'function');
  assert.equal(module.default.marker, 'kept');
  assert.equal(await module.default.scheduled(), 'scheduled');
  const asset = await fetch('data:text/css,a{}');
  assert.throws(() => asset.headers.set('x', 'y'), /immutable/);
  const env = { ...metadata, ASSETS: { fetch: async () => asset } };
  const response = await module.default.fetch(
    new Request('https://x/a.css'),
    env
  );
  assert.equal(response.headers.get(BUILD_STAMP_HEADER), STAMP);
  assert.equal(await response.text(), 'a{}');
  // Without the version binding the stamp can never match a version.
  const unbound = await module.default.fetch(new Request('https://x/'), {
    ASSETS: { fetch: async () => new Response('') },
  });
  assert.equal(unbound.headers.get(BUILD_STAMP_HEADER), `${WORKER}@unknown`);
});

test('a class handler is subclassed so its fetch is stamped', async () => {
  const module = await stampedEntry(`
    export default class Entry {
      constructor(name, env) { this.name = name; this.env = env; }
      async fetch() { return new Response(this.name, { status: 404 }); }
    }
  `);
  const response = await new module.default('entry', metadata).fetch();
  assert.equal(response.status, 404);
  assert.equal(response.headers.get(BUILD_STAMP_HEADER), STAMP);
  assert.equal(await response.text(), 'entry');
});

test('a WebSocket upgrade keeps its response object', async () => {
  const module = await stampedEntry(`
    const upgrade = new Response(null);
    upgrade.webSocket = {};
    export const sent = upgrade;
    export default { fetch: async () => upgrade };
  `);
  const response = await module.default.fetch(
    new Request('https://x/'),
    metadata
  );
  assert.equal(response, module.sent);
  assert.equal(response.headers.get(BUILD_STAMP_HEADER), STAMP);
});

test('stamping needs a full sha, a free module name and run_worker_first', () => {
  const config = {
    name: WORKER,
    env: { ASSETS: { type: 'assets' } },
    manifest: {
      type: 'complete',
      mainModule: 'index.js',
      modules: { 'index.js': { type: 'esm' } },
    },
    assets: { runWorkerFirst: true },
  };
  const { workerConfig, module, source, binding, worker } = applyBuildStamp(
    config,
    SHA
  );
  assert.equal(module, STAMP_MODULE);
  assert.equal(binding, VERSION_BINDING);
  assert.equal(worker, WORKER);
  assert.deepEqual(workerConfig.env, {
    ASSETS: { type: 'assets' },
    [VERSION_BINDING]: { type: 'unsafe:version_metadata' },
  });
  assert.ok(source.includes(JSON.stringify(WORKER)));
  assert.equal(workerConfig.manifest.mainModule, STAMP_MODULE);
  assert.deepEqual(workerConfig.manifest.modules, {
    'index.js': { type: 'esm' },
    [STAMP_MODULE]: { type: 'esm' },
  });
  assert.match(source, /from "\.\/index\.js"/);
  assert.equal(config.manifest.mainModule, 'index.js');
  assert.throws(() => applyBuildStamp(config, 'short'), /40-hex sha/);
  assert.throws(
    () => applyBuildStamp(workerConfig, SHA),
    /already exists in the bundle/
  );
  for (const runWorkerFirst of [false, undefined, ['/api/*']])
    assert.throws(
      () => applyBuildStamp({ ...config, assets: { runWorkerFirst } }, SHA),
      /run_worker_first: true/
    );
  assert.ok(applyBuildStamp({ ...config, assets: undefined }, SHA));
  assert.throws(
    () =>
      applyBuildStamp(
        { ...config, env: { [VERSION_BINDING]: { type: 'text', value: 'x' } } },
        SHA
      ),
    /already bound to something else/
  );
});

test('missing mounted assets cannot be cached by a browser or CDN', async () => {
  const module = await stampedEntry(
    `export default {fetch(){return new Response(null,{status:404,headers:{'Cache-Control':'public, max-age=500'}})}}`
  );
  const response = await module.default.fetch(
    new Request('https://tuturuuu.com/contacts/assets/missing.js'),
    metadata
  );
  assert.equal(response.status, 404);
  assert.equal(response.headers.get(BUILD_STAMP_HEADER), STAMP);
  for (const name of [
    'Cache-Control',
    'CDN-Cache-Control',
    'Cloudflare-CDN-Cache-Control',
  ])
    assert.equal(response.headers.get(name), 'no-store');
});
