import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { bindingTypes, generateTypes } from './cf-dry-types.mjs';
import {
  cfCli,
  checkPrebuilt,
  deploymentConfig,
  dryRun,
} from './cf-dry-worker.mjs';

function workspace(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cf-dry-test-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const database = {
  binding: 'LETTIN_DB',
  database_name: 'fixture',
  database_id: '12345678-1234-4234-9234-123456789abc',
};
const config = {
  name: 'tuturuuu-lettin-vite-staging',
  compatibility_date: '2026-10-12',
  main: 'index.js',
  no_bundle: true,
  assets: { directory: '../client', binding: 'ASSETS', run_worker_first: true },
  vars: { TUTURUUU_NOINDEX: '1' },
  d1_databases: [{ ...database, migrations_dir: '../../migrations' }],
  r2_buckets: [{ binding: 'LETTIN_MEDIA', bucket_name: 'fixture' }],
};

test('only the known local migration directory is excluded', () => {
  const before = structuredClone(config);
  assert.deepEqual(deploymentConfig(config), {
    ...before,
    d1_databases: [database],
  });
  assert.deepEqual(config, before);
  for (const delta of [
    { name: 'another-worker' },
    { routes: ['example.org'] },
    { migrations: [{ tag: 'v1' }] },
    { d1_databases: [{ ...database, migrations_dir: 'unexpected' }] },
    { d1_databases: [{ ...config.d1_databases[0], binding: 'OTHER' }] },
  ])
    assert.throws(() => deploymentConfig({ ...config, ...delta }));
  assert.throws(() => bindingTypes({ ...config, vars: { ASSETS: 'text' } }));
  assert.deepEqual(
    {
      ...bindingTypes({
        assets: config.assets,
        secrets: { required: ['KEY'] },
        services: [{ binding: 'GUARD' }],
        durable_objects: { bindings: [{ name: 'LIVE' }] },
      }),
    },
    {
      ASSETS: 'Fetcher',
      KEY: 'string',
      GUARD: 'Service',
      LIVE: 'DurableObjectNamespace',
    }
  );
});

test('prebuilt dry run keeps credentials out, propagates errors and rejects mutations', (t) => {
  const root = workspace(t);
  const tree = join(root, '.cloudflare/output/v1');
  mkdirSync(tree, { recursive: true });
  const file = join(tree, 'config.json');
  writeFileSync(file, '{}');
  const success = { status: 0, stdout: '', stderr: '--dry-run: exiting now.' };
  for (const stderr of ['', 'Dry run: no traffic changes.'])
    assert.throws(
      () => checkPrebuilt(root, () => ({ ...success, stderr })),
      /missing cf dry-run completion/
    );
  assert.throws(
    () => checkPrebuilt(root, () => ({ ...success, status: 1 })),
    /cf rejected/
  );
  let home;
  checkPrebuilt(root, (node, args, options) => {
    assert.equal(node, process.execPath);
    assert.deepEqual(args, [
      cfCli(),
      'deploy',
      '--prebuilt',
      '--mode',
      'production',
      '--dry-run',
      '--no-provision',
    ]);
    assert.equal(options.cwd, root);
    home = options.env.HOME;
    assert.ok(existsSync(home));
    assert.deepEqual(Object.keys(options.env).sort(), [
      'CF_SEND_TELEMETRY',
      'CI',
      'HOME',
      'PATH',
    ]);
    return success;
  });
  assert.equal(existsSync(home), false);
  assert.throws(
    () =>
      checkPrebuilt(root, () => {
        throw new Error('tool failed');
      }),
    /tool failed/
  );
  assert.throws(
    () => checkPrebuilt(root, () => writeFileSync(file, 'changed')),
    /changed output/
  );
});

test('cf checks an isolated bundle and proves its standalone environment without editing the source', async (t) => {
  const root = workspace(t);
  const server = join(root, 'dist/native');
  const client = join(root, 'dist/client');
  mkdirSync(server, { recursive: true });
  mkdirSync(client);
  const path = join(server, 'config.json');
  const code = 'export default {fetch(){return new Response("ok")}}';
  writeFileSync(path, JSON.stringify(config));
  writeFileSync(join(server, 'index.js'), code);
  writeFileSync(join(client, 'asset.txt'), 'unchanged');
  const output = join(root, 'output');
  const args = ['--dry-run', 'void', path, output, 'a'.repeat(40)];
  await assert.rejects(dryRun([...args, '--publish']));
  await assert.rejects(dryRun(['--dry-run=false', ...args.slice(1)]));
  const types = join(root, 'env.d.ts');
  generateTypes([path, 'FixtureGeneratedEnv', types]);
  assert.equal(
    readFileSync(types, 'utf8'),
    `interface FixtureGeneratedEnv {
  ASSETS: Fetcher;
  TUTURUUU_NOINDEX: "1";
  LETTIN_MEDIA: R2Bucket;
  LETTIN_DB: D1Database;
}
`
  );
  const receipt = await dryRun(args);
  assert.equal(receipt.name, config.name);
  assert.equal(readFileSync(path, 'utf8'), JSON.stringify(config));
  const worker = join(output, '.cloudflare/output/v1/workers/default');
  assert.equal(readFileSync(join(worker, 'bundle/index.js'), 'utf8'), code);
  assert.equal(
    readFileSync(join(worker, 'assets/asset.txt'), 'utf8'),
    'unchanged'
  );
  const { env } = JSON.parse(
    readFileSync(join(worker, 'worker.config.json'), 'utf8')
  );
  assert.deepEqual(env.LETTIN_DB, { type: 'd1', id: database.database_id });
  assert.deepEqual(env.LETTIN_MEDIA, { type: 'r2', name: 'fixture' });
  // Repeat the same real command with a deliberately broken Worker.
  // Only a CLI rejection counts, not an adapter error or silent exit.
  writeFileSync(join(worker, 'worker.config.json'), '{broken');
  assert.throws(
    () => checkPrebuilt(output),
    (error) =>
      error.message.includes('cf rejected prebuilt output') &&
      Number.isInteger(error.actual) &&
      error.actual > 0
  );
});
