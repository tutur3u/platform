import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRegularFileSync } from '../safe-fs.js';
import {
  assertBuildOutputAccount,
  BUILD_OUTPUT_PREFIX,
} from './cf-build-output-account.mjs';
import { sealBuildOutput } from './cf-build-output-tree.mjs';
import { readJsonc } from './gateway-deploy-config.mjs';
import { emitVoidCfOutput } from './void-cf-output.mjs';

const account = 'e8912e2867beecc673d171907bf09649';

// Qualification only. A version upload cannot establish that the deployed
// SQLite namespace, rollback version and custom domain will survive cutover.
export function checkColabSource(source) {
  assert.equal(source.name, 'tuturuuu-colab');
  assert.equal(source.account_id, account);
  assert.equal(source.main, 'src/server/worker.ts');
  // Source-only assertion. Build Output cannot prove domain assignment.
  assert.deepEqual(source.routes, [
    { pattern: 'colab.tuturuuu.com', custom_domain: true },
  ]);
  assert.deepEqual(source.durable_objects, {
    bindings: [{ name: 'ROOMS', class_name: 'ColabRoom' }],
  });
  assert.deepEqual(source.migrations, [
    { tag: 'v1', new_sqlite_classes: ['ColabRoom'] },
  ]);
  assert.deepEqual(source.secrets, { required: ['COLAB_SESSION_SECRET'] });
  assert.deepEqual(source.assets, {
    directory: './dist',
    binding: 'ASSETS',
    not_found_handling: 'single-page-application',
    run_worker_first: [
      '/',
      '/join',
      '/host',
      '/guide',
      '/workshops',
      '/api/*',
      '/auth/*',
      '/verify-token',
    ],
  });
}

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

export async function qualifyColab(config, bundle, destination, sha) {
  assert.match(sha ?? '', /^[a-f0-9]{40}$/u);
  const { $schema, ...source } = readJsonc(config);
  checkColabSource(source);
  const assets = resolve(dirname(config), source.assets.directory);
  const entries = readdirSync(bundle);
  const entrypoints = entries.filter((name) => /^worker\.m?js$/u.test(name));
  assert.equal(entrypoints.length, 1, 'expected one Colab entrypoint');
  const [main] = entrypoints;
  // Refuse additional modules until their upload rules are qualified.
  for (const item of entries)
    assert.ok(
      [main, `${main}.map`, 'README.md'].includes(item),
      'unexpected Colab bundle file'
    );
  const bytes = readRegularFileSync(join(bundle, main));
  assert.ok(bytes.includes(sha), 'missing baked commit');
  assert.ok(bytes.includes('ColabRoom'), 'missing room class');
  const configPath = join(bundle, 'colab-emitted.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      ...source,
      main,
      no_bundle: true,
      assets: { ...source.assets, directory: assets },
    }),
    { flag: 'wx' }
  );
  const receipt = await emitVoidCfOutput({
    configPath,
    destination,
    sourceSha: sha,
  });
  const { workerConfig: worker, files } = receipt;
  const prefix = `${BUILD_OUTPUT_PREFIX}workers/default/`;
  assertBuildOutputAccount(destination, account);
  assert.equal(worker.compatibilityDate, source.compatibility_date);
  assert.deepEqual(worker.compatibilityFlags, source.compatibility_flags);
  assert.deepEqual(worker.observability, {
    enabled: source.observability.enabled,
    headSamplingRate: source.observability.head_sampling_rate,
  });
  assert.equal(receipt.suppliers.cf, '1.4.0');
  assert.equal(receipt.migrationTag, 'v1');
  assert.ok(!Object.hasOwn(worker, 'exports'));
  assert.equal(worker.name, source.name);
  assert.deepEqual(worker.env.ROOMS, {
    type: 'unsafe:durable_object_namespace',
    class_name: 'ColabRoom',
  });
  assert.deepEqual(worker.env.ASSETS, { type: 'assets' });
  assert.deepEqual(worker.env.COLAB_SESSION_SECRET, { type: 'secret' });
  for (const [key, value] of Object.entries(source.vars))
    assert.deepEqual(worker.env[key], { type: 'text', value });
  assert.deepEqual(worker.assets, {
    runWorkerFirst: source.assets.run_worker_first,
    notFoundHandling: source.assets.not_found_handling,
  });
  assert.equal(receipt.moduleCount, 1);
  assert.equal(files[`${prefix}bundle/${main}`], hash(bytes));
  let assetCount = 0;
  const tree = readdirSync(assets, { recursive: true, withFileTypes: true });
  for (const item of tree) {
    if (item.isDirectory()) continue;
    assert.ok(item.isFile());
    const path = join(item.parentPath, item.name);
    const key = path.slice(assets.length + 1);
    const digest = hash(readRegularFileSync(path));
    assert.equal(files[`${prefix}assets/${key}`], digest);
    assetCount++;
  }
  assert.ok(files[`${prefix}assets/index.html`]);
  assert.equal(assetCount, receipt.assetCount);
  const digest = sealBuildOutput(destination, sha);
  assert.equal(digest, receipt.treeSha256);
  return { digest, assetCount, workerHash: hash(bytes), sourceSha: sha };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  assert.equal(args.length, 3, 'expected config, bundle and output paths');
  const summary = await qualifyColab(...args, process.env.GITHUB_SHA);
  console.log(JSON.stringify(summary));
}
