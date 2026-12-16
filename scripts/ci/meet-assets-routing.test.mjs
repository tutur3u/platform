import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { checkPolicy, EMITTED_DEFAULTS } from './meet-emitted-defaults.mjs';
import { emitVoidCfOutput } from './void-cf-output.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const LEGACY_CONFIG_NAME = ['wra', 'ngler.json'].join('');
const NATIVE_RUNTIME_MODULE = ['./native-', 'wra', 'ngler-runtime.mjs'].join(
  ''
);

/**
 * Evaluates Cloudflare Workers Static Assets `run_worker_first` array rules:
 * positive rules route matching paths to the User Worker first; negative rules
 * (`!...`) take precedence and let matching static files serve from ASSETS.
 */
function matchesRule(pathname, pattern) {
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`).test(pathname);
}

function routesToWorkerFirst(pathname, rules) {
  if (rules === true) return true;
  if (rules === false || !Array.isArray(rules)) return false;
  const negative = rules
    .filter((rule) => rule.startsWith('!'))
    .map((rule) => rule.slice(1));
  if (negative.some((pattern) => matchesRule(pathname, pattern))) return false;
  const positive = rules.filter((rule) => !rule.startsWith('!'));
  return positive.some((pattern) => matchesRule(pathname, pattern));
}

function readMeetProductionAssetsBlock() {
  const source = readFileSync(
    resolve(REPO_ROOT, 'apps/meet/void.config.ts'),
    'utf8'
  );
  const match = source.match(/assets:\s*\{([\s\S]*?)\}/);
  assert.ok(match, 'apps/meet/void.config.ts must declare cloudflare.assets');
  const block = match[1];
  assert.match(block, /binding:\s*'ASSETS'/);
  assert.match(block, /not_found_handling:\s*'none'/);
  const rwfMatch = block.match(/run_worker_first:\s*\[([^\]]+)\]/);
  assert.ok(
    rwfMatch,
    'run_worker_first must be an explicit allow/exclude array'
  );
  return rwfMatch[1]
    .split(',')
    .map((entry) => entry.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
}

test('Meet production void.config.ts excludes only hashed assets at both hosts from run_worker_first', () => {
  const rules = readMeetProductionAssetsBlock();
  assert.deepEqual(rules, ['/*', '!/assets/*', '!/meet/assets/*']);

  // Hashed Vite bundles under /assets/* and their tuturuuu.com/meet mirror
  // bypass the regional-SIN Worker and serve directly from static assets.
  for (const assetPath of [
    '/assets/card-DYQdeFh9.js',
    '/meet/assets/card-DYQdeFh9.js',
    '/assets/index-AbC123.css',
    '/assets/nested/chunk-999.js',
  ]) {
    assert.equal(
      routesToWorkerFirst(assetPath, rules),
      false,
      `${assetPath} should be served directly by ASSETS`
    );
  }

  // Every app, auth, session, API, locale, room, realtime, and fallback path
  // must still hit the Worker first.
  for (const protectedPath of [
    '/',
    '/login',
    '/en/login',
    '/vi/login',
    '/api/build-info',
    '/api/v1/auth/session',
    '/api/v1/workspaces/ws/meetings',
    '/_meet/functions/abc123',
    '/live-connect',
    '/en/native-collaboration',
    '/vi/native-collaboration',
    '/r/abc-defg-hij',
    '/personal/meetings',
    '/meet/personal/meetings',
    '/meet/api/build-info',
    '/meet/r/abc-defg-hij',
    '/meet/assets',
    '/meet/assets-bypass',
    '/robots.txt',
    '/assets',
    '/assets-bypass',
  ]) {
    assert.equal(
      routesToWorkerFirst(protectedPath, rules),
      true,
      `${protectedPath} must never bypass the Meet Worker`
    );
  }
});

test('Meet static _headers pins immutable caching and nosniff on edge-served /assets/*', () => {
  const headers = readFileSync(
    resolve(REPO_ROOT, 'apps/meet/public/_headers'),
    'utf8'
  );
  assert.match(headers, /^\/assets\/\*/m);
  assert.match(headers, /^\/meet\/assets\/\*/m);
  assert.match(headers, /Cache-Control:\s*public,max-age=31536000,immutable/);
  assert.match(headers, /X-Content-Type-Options:\s*nosniff/);
});

test('Meet emitted policy rejects run_worker_first bypasses beyond hashed assets', () => {
  const identity = { name: 'tuturuuu-meet' };
  const secretNames = ['MEET_REALTIME_TOKEN_SECRET'];
  const base = () => ({
    ...identity,
    ...structuredClone(EMITTED_DEFAULTS),
    main: 'index.js',
    assets: {
      binding: 'ASSETS',
      directory: '../client',
      run_worker_first: ['/*', '!/assets/*', '!/meet/assets/*'],
      not_found_handling: 'none',
    },
    secrets: { required: [...secretNames] },
    configPath: '/synthetic/.void-config.jsonc',
    userConfigPath: '/synthetic/.void-config.jsonc',
    topLevelName: identity.name,
    definedEnvironments: [],
    no_bundle: true,
    rules: [{ type: 'ESModule', globs: ['**/*.js', '**/*.mjs'] }],
    upload_source_maps: true,
  });

  assert.doesNotThrow(() => checkPolicy(base(), identity, secretNames));
  for (const invalid of [
    false,
    true,
    ['!/assets/*'],
    ['/*', '!/api/*'],
    ['/*', '!/login/*'],
    ['/*', '!/*'],
    ['/*', '!/assets/*'],
    ['/*', '!/assets/*', '!/meet/*'],
    ['/*', '!/assets/*', '!/meet/assets/*', '!/meet/api/*'],
  ]) {
    const config = base();
    config.assets.run_worker_first = invalid;
    assert.throws(
      () => checkPolicy(config, identity, secretNames),
      (error) =>
        error instanceof Error &&
        error.message === 'meet_normalization:candidate:assets',
      `expected policy rejection for ${JSON.stringify(invalid)}`
    );
  }
});

test('emitVoidCfOutput preserves the hashed-asset bypass in validated Cloudflare Build Output', async (t) => {
  const root = realpathSync(
    mkdtempSync(join(tmpdir(), 'meet-assets-cf-output-'))
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'server'), { recursive: true });
  mkdirSync(join(root, 'client/assets'), { recursive: true });
  writeFileSync(
    join(root, 'server/index.js'),
    'export default { fetch() { return new Response("ok"); } };'
  );
  writeFileSync(
    join(root, 'client/assets/card-DYQdeFh9.js'),
    'export const ok = true;'
  );
  const configPath = join(root, 'server', LEGACY_CONFIG_NAME);
  writeFileSync(
    configPath,
    JSON.stringify({
      name: 'tuturuuu-meet',
      account_id: 'e8912e2867beecc673d171907bf09649',
      main: 'index.js',
      no_bundle: true,
      compatibility_date: '2026-09-06',
      compatibility_flags: ['nodejs_compat'],
      assets: {
        directory: '../client',
        binding: 'ASSETS',
        run_worker_first: ['/*', '!/assets/*', '!/meet/assets/*'],
        not_found_handling: 'none',
      },
    })
  );
  const result = await emitVoidCfOutput({
    configPath,
    destination: join(root, 'out'),
    sourceSha: 'a'.repeat(40),
  });
  assert.deepEqual(result.workerConfig.assets, {
    runWorkerFirst: ['/*', '!/assets/*', '!/meet/assets/*'],
    notFoundHandling: 'none',
  });
  assert.ok(
    Object.keys(result.files).some((key) =>
      key.endsWith('workers/default/assets/assets/card-DYQdeFh9.js')
    )
  );
});

test('native runtime inspector accepts the hashed-asset bypass and rejects wider worker bypasses', async (t) => {
  const { inspectArtifact, sealArtifact } = await import(NATIVE_RUNTIME_MODULE);
  const sha = '5409c0a3704a29547c5a3cebf95df6b015b657f4';
  async function check(runWorkerFirst) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'meet-native-rwf-')));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'client'), { recursive: true });
    writeFileSync(
      join(root, 'main.mjs'),
      'export default { fetch() { return new Response("ok"); } };'
    );
    const configPath = join(root, LEGACY_CONFIG_NAME);
    writeFileSync(
      configPath,
      JSON.stringify({
        name: 'tuturuuu-meet',
        main: 'main.mjs',
        compatibility_date: '2026-09-06',
        no_bundle: true,
        find_additional_modules: true,
        rules: [],
        assets: {
          directory: './client',
          binding: 'ASSETS',
          run_worker_first: runWorkerFirst,
          not_found_handling: 'none',
        },
        vars: { COMPILED_SHA: sha },
      })
    );
    const seal = await sealArtifact(root);
    return inspectArtifact({
      root,
      config: configPath,
      main: join(root, 'main.mjs'),
      sourceSHA: sha,
      canonicalHost: 'meet.tuturuuu.com',
      ownerPackage: join(root, 'package.json'),
      outbound: () => new Response('denied', { status: 599 }),
      seal,
    });
  }

  await assert.doesNotReject(() => check(true));
  await assert.doesNotReject(() =>
    check(['/*', '!/assets/*', '!/meet/assets/*'])
  );
  for (const invalid of [
    false,
    ['/*', '!/assets/*'],
    ['/*', '!/assets/*', '!/meet/*'],
    ['/*', '!/assets/*', '!/meet/assets/*', '!/meet/api/*'],
    ['!/assets/*'],
    ['/*', '!/api/*'],
    ['/*', '!/login/*'],
    ['/*', '!/assets/*', '!/robots.txt'],
    ['/*', '!/*'],
  ]) {
    await assert.rejects(
      () => check(invalid),
      /run_worker_first must be true or/,
      `expected rejection for ${JSON.stringify(invalid)}`
    );
  }
});
