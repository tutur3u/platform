import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import legacyPaths from './legacy-worker-artifact-paths.json' with { type: 'json' };
import { verifyWorkspaceSecretsOutput } from './workspace-secrets-output-validation.mjs';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const CLI_ENTRY = path.join(
  REPO_ROOT,
  'scripts/ci/verify-workspace-secrets-output.mjs'
);
const REJECTED = 'Workspace Secrets Build Output rejected';

function productionWorker() {
  return {
    accountId: 'e8912e2867beecc673d171907bf09649',
    buildContext: { mode: 'production', isPreview: false },
    worker: {
      name: 'tuturuuu-workspace-secrets',
      workersDev: false,
      previewUrls: false,
      observability: { logs: { invocationLogs: false } },
      env: {
        AI_BYOK_ENABLED: { type: 'text', value: 'false' },
        AI_BYOK_WORKSPACE_ALLOWLIST: { type: 'text', value: '' },
        AI_BYOK_ALLOWLIST_EXPIRES_AT: { type: 'text', value: '' },
        PLATFORM_PROVIDER_ENVIRONMENT: { type: 'text', value: 'production' },
        WORKSPACE_SECRETS_KEK_ACTIVE_VERSION: { type: 'text', value: '1' },
        PLATFORM_PROVIDER_FINGERPRINT_KEY: { type: 'secret' },
        SUPABASE_SECRET_KEY: { type: 'secret' },
        SUPABASE_URL: { type: 'secret' },
        WORKSPACE_SECRETS_KEK_V1: { type: 'secret' },
        PLATFORM_PROVIDER_ADMIN_DB: { type: 'hyperdrive', id: '1'.repeat(32) },
        PLATFORM_PROVIDER_RUNTIME_DB: {
          type: 'hyperdrive',
          id: '2'.repeat(32),
        },
        PLATFORM_PROVIDER_VERIFY_DB: { type: 'hyperdrive', id: '3'.repeat(32) },
      },
    },
  };
}

test('admits the private Worker and checks the requested feature flag', () => {
  const config = productionWorker();
  verifyWorkspaceSecretsOutput(config, false);
  assert.throws(() => verifyWorkspaceSecretsOutput(config, true));
  config.worker.env.AI_BYOK_ENABLED.value = 'true';
  verifyWorkspaceSecretsOutput(config, true);
});

test('refuses public routes, invocation logging and shared database roles', () => {
  for (const change of [
    (worker) => (worker.name = 'another-production-worker'),
    (worker) => (worker.workersDev = true),
    (worker) => (worker.domains = ['secret.example.test']),
    (worker) => (worker.observability.logs.invocationLogs = true),
    (worker) =>
      (worker.env.PLATFORM_PROVIDER_RUNTIME_DB.id =
        worker.env.PLATFORM_PROVIDER_ADMIN_DB.id),
    (worker) =>
      (worker.env.WORKSPACE_SECRETS_KEK_V1 = {
        type: 'text',
        value: 'synthetic-secret',
      }),
  ]) {
    const config = productionWorker();
    change(config.worker);
    assert.throws(() => verifyWorkspaceSecretsOutput(config, false));
  }
});

function outputFixture(t) {
  const fixture = fs.mkdtempSync(
    path.join(fs.realpathSync(tmpdir()), 'workspace-secrets-output-')
  );
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const output = path.join(fixture, '.cloudflare', 'output', 'v1');
  const workerDir = path.join(output, 'workers', 'default');
  const bundle = path.join(workerDir, 'bundle');
  fs.mkdirSync(bundle, { recursive: true });
  fs.writeFileSync(path.join(bundle, 'index.js'), 'export default {};');
  const { worker, accountId, buildContext } = productionWorker();
  const rootConfig = path.join(output, 'config.json');
  const workerConfig = path.join(workerDir, 'worker.config.json');
  fs.writeFileSync(
    rootConfig,
    JSON.stringify({ buildContext, settings: { accountId } })
  );
  const writeWorker = (name) =>
    fs.writeFileSync(
      workerConfig,
      JSON.stringify({
        ...worker,
        name,
        manifest: { type: 'partial', mainModule: 'index.js', modules: {} },
      })
    );
  writeWorker(worker.name);
  return { fixture, rootConfig, workerConfig, worker, writeWorker, bundle };
}

test('Vault refuses nested container outputs, bundle type changes and legacy root configs', (t) => {
  const { fixture, bundle } = outputFixture(t);
  const accepted = [];
  const run = () =>
    spawnSync(process.execPath, [CLI_ENTRY, fixture], {
      encoding: 'utf8',
      env: {},
      timeout: 5000,
    });
  for (const extension of legacyPaths.rootConfigExtensions) {
    const filename = `${legacyPaths.rootConfigStem}.${extension}`;
    const file = path.join(fixture, filename);
    fs.writeFileSync(file, '');
    if (run().status !== 1) accepted.push(filename);
    fs.unlinkSync(file);
  }
  const nested = path.join(bundle, 'nested', 'containers');
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(nested, 'image.tar'), '');
  if (run().status !== 1) accepted.push('nested container output');
  fs.rmSync(path.join(bundle, 'nested'), { recursive: true });
  fs.renameSync(bundle, path.join(fixture, 'moved-bundle'));
  fs.writeFileSync(bundle, '');
  if (run().status !== 1) accepted.push('non-directory bundle');
  assert.deepEqual(accepted, []);
});

test('Vault admits v1 and rejects an extra or replacement v0 output', (t) => {
  const { fixture, rootConfig } = outputFixture(t);
  const v1 = path.dirname(rootConfig);
  const v0 = path.join(path.dirname(v1), 'v0');
  const run = () =>
    spawnSync(process.execPath, [CLI_ENTRY, fixture], {
      encoding: 'utf8',
      env: {},
      timeout: 5000,
    }).status;
  assert.equal(run(), 0);
  fs.cpSync(v1, v0, { recursive: true });
  assert.equal(run(), 1);
  fs.rmSync(v1, { recursive: true });
  assert.equal(run(), 1);
});

test('Vault requires a regular main module inside the emitted bundle', (t) => {
  const { fixture, bundle, workerConfig } = outputFixture(t);
  const accepted = [];
  const run = () =>
    spawnSync(process.execPath, [CLI_ENTRY, fixture], {
      encoding: 'utf8',
      env: {},
      timeout: 5000,
    });
  const config = JSON.parse(fs.readFileSync(workerConfig, 'utf8'));
  for (const invalid of ['missing.js', '../outside.js', '/index.js', '.']) {
    config.manifest.mainModule = invalid;
    fs.writeFileSync(workerConfig, JSON.stringify(config));
    if (run().status !== 1) accepted.push(invalid);
  }
  config.manifest.mainModule = 'index.js';
  fs.writeFileSync(workerConfig, JSON.stringify(config));
  const main = path.join(bundle, 'index.js');
  fs.unlinkSync(main);
  fs.writeFileSync(path.join(bundle, 'other.js'), '');
  fs.symlinkSync('other.js', main);
  if (run().status !== 1) accepted.push('symlink entrypoint');
  assert.deepEqual(accepted, []);
});

test('Vault refuses symlinked source ancestors and retains an independent verified snapshot', (t) => {
  const { fixture, workerConfig, writeWorker } = outputFixture(t);
  const outside = fs.mkdtempSync(
    path.join(fs.realpathSync(tmpdir()), 'vault-ancestor-')
  );
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.symlinkSync(path.dirname(fixture), path.join(outside, 'ancestor'));
  const run = (source, ...args) =>
    spawnSync(process.execPath, [CLI_ENTRY, source, ...args], {
      encoding: 'utf8',
      env: {},
      timeout: 5000,
    });
  const link = path.join(outside, 'ancestor', path.basename(fixture));
  assert.equal(run(link).status, 1);

  const result = run(fixture, '--keep-snapshot');
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const snapshot = result.stdout.trim();
  assert.ok(path.isAbsolute(snapshot));
  t.after(() => fs.rmSync(snapshot, { recursive: true, force: true }));
  assert.equal(fs.statSync(snapshot).mode & 0o777, 0o700);
  const saved = path.join(snapshot, path.relative(fixture, workerConfig));
  writeWorker('different-worker-after-verification');
  assert.equal(
    JSON.parse(fs.readFileSync(saved, 'utf8')).name,
    'tuturuuu-workspace-secrets'
  );
  assert.equal(run(snapshot).status, 0);
  assert.equal(run(fixture).status, 1);
});

test('the CLI enforces the Worker name from its direct and symlinked paths', (t) => {
  const { fixture, worker, writeWorker } = outputFixture(t);

  const entry = CLI_ENTRY;
  const alias = path.join(fixture, 'verify.mjs');
  fs.symlinkSync(entry, alias);
  for (const workerName of [worker.name, 'another-production-worker']) {
    writeWorker(workerName);
    for (const script of [entry, alias]) {
      const result = spawnSync(process.execPath, [script, fixture], {
        encoding: 'utf8',
        env: {},
        timeout: 5000,
      });
      assert.ifError(result.error);
      assert.equal(result.signal, null);
      if (workerName === worker.name) {
        assert.equal(result.status, 0, result.stderr);
      } else {
        assert.notEqual(
          result.status,
          0,
          `accepted mismatched Worker via ${script}`
        );
        assert.equal(result.stderr.trim(), REJECTED);
      }
    }
  }

  const decoy = path.join(fixture, 'decoy.mjs');
  const loader = path.join(fixture, 'retarget-alias.mjs');
  fs.writeFileSync(decoy, '');
  // Retarget only after Node has selected and loaded the real entry module.
  fs.writeFileSync(
    loader,
    `import { symlinkSync, unlinkSync } from 'node:fs';

export async function load(url, context, nextLoad) {
  const loaded = await nextLoad(url, context);
  if (url === ${JSON.stringify(pathToFileURL(fs.realpathSync(entry)).href)}) {
    unlinkSync(${JSON.stringify(alias)});
    symlinkSync(${JSON.stringify(decoy)}, ${JSON.stringify(alias)});
  }
  return loaded;
}
`
  );
  const result = spawnSync(
    process.execPath,
    ['--loader', loader, alias, fixture],
    { encoding: 'utf8', env: {}, timeout: 5000 }
  );
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(fs.realpathSync(alias), fs.realpathSync(decoy));
  assert.notEqual(
    result.status,
    0,
    'accepted mismatched Worker after retarget'
  );
  assert.ok(result.stderr.includes(REJECTED));
  assert.ok(!result.stderr.includes('another-production-worker'));
});

test('the CLI rejects missing output without import.meta.main', (t) => {
  const fixture = fs.mkdtempSync(path.join(tmpdir(), 'workspace-secrets-cli-'));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const loader = path.join(fixture, 'without-meta-main.mjs');
  fs.writeFileSync(
    loader,
    `export async function load(url, context, nextLoad) {
  const loaded = await nextLoad(url, context);
  if (url !== ${JSON.stringify(pathToFileURL(fs.realpathSync(CLI_ENTRY)).href)}) return loaded;
  const mask = 'delete import.meta.main; if (typeof import.meta.main !== "undefined") throw new Error("meta.main was not removed");\\n';
  return { ...loaded, source: mask + String(loaded.source) };
}
`
  );
  const missing = path.join(fixture, 'missing-build-output');
  const result = spawnSync(
    process.execPath,
    ['--loader', loader, CLI_ENTRY, missing],
    { encoding: 'utf8', env: {}, timeout: 5000 }
  );
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.notEqual(result.status, 0);
  assert.ok(result.stderr.includes(REJECTED));
  assert.ok(!result.stderr.includes(missing));
});

test('the CLI rejects in-tree configuration and ancestor symlinks', (t) => {
  const { fixture, workerConfig } = outputFixture(t);
  const movedFile = path.join(fixture, 'moved.config.json');
  fs.renameSync(workerConfig, movedFile);
  fs.symlinkSync(movedFile, workerConfig);
  const run = () =>
    spawnSync(process.execPath, [CLI_ENTRY, fixture], {
      encoding: 'utf8',
      env: {},
      timeout: 5000,
    });
  let result = run();
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), REJECTED);

  fs.unlinkSync(workerConfig);
  fs.renameSync(movedFile, workerConfig);
  const workerDir = path.dirname(workerConfig);
  const movedDir = path.join(fixture, 'moved-worker');
  fs.renameSync(workerDir, movedDir);
  fs.symlinkSync(movedDir, workerDir);
  result = run();
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), REJECTED);
});

test('Vault rejects the in-tree root configuration symlink allowed for preview', (t) => {
  const { fixture, rootConfig } = outputFixture(t);
  const target = path.join(fixture, 'emitted-config.json');
  fs.renameSync(rootConfig, target);
  fs.symlinkSync(target, rootConfig);
  const result = spawnSync(process.execPath, [CLI_ENTRY, fixture], {
    encoding: 'utf8',
    env: {},
    timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), REJECTED);
});

test('the CLI keeps invalid artifact values and parser errors out of output', (t) => {
  const { fixture, rootConfig } = outputFixture(t);
  const sentinel = 'synthetic-do-not-print-artifact-value';
  for (const content of [sentinel, JSON.stringify({ accountId: sentinel })]) {
    fs.writeFileSync(rootConfig, content);
    const result = spawnSync(process.execPath, [CLI_ENTRY, fixture], {
      encoding: 'utf8',
      env: {},
      timeout: 5000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim(), REJECTED);
  }
});

test('Vault refuses container declarations and emitted container output', (t) => {
  const { fixture, rootConfig, workerConfig } = outputFixture(t);
  const run = () =>
    spawnSync(process.execPath, [CLI_ENTRY, fixture], {
      encoding: 'utf8',
      env: {},
      timeout: 5000,
    });
  for (const file of [rootConfig, workerConfig]) {
    const original = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(
      file,
      JSON.stringify({
        ...JSON.parse(original),
        containers: [{ image: 'fixture-private-image' }],
      })
    );
    const result = run();
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(result.stderr.trim(), REJECTED);
    fs.writeFileSync(file, original);
  }
  fs.mkdirSync(path.join(path.dirname(rootConfig), 'containers'));
  const result = run();
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), REJECTED);
});

test('the credentialed step verifies the Vault target before calling cf', () => {
  const workflow = fs.readFileSync(
    path.join(REPO_ROOT, '.github/workflows/workspace-secrets-cloudflare.yaml'),
    'utf8'
  );
  const publish = workflow.split('- name: Deploy the sealed Worker')[1];
  assert.ok(publish);
  const enter = publish.indexOf('cd "$verified_output"');
  const verify = publish.indexOf(
    'env -u CLOUDFLARE_API_TOKEN node "$verifier" "$SEALED_OUTPUT" --keep-snapshot'
  );
  const deploy = publish.indexOf('"$cf_bin" deploy --prebuilt');
  assert.ok(verify >= 0 && enter > verify && deploy > enter);
  assert.ok(publish.includes('chmod -R a-w "$verified_output"'));
  assert.ok(workflow.includes('chmod -R a-w "$sealed_output"'));
});

test('workspace-secrets turbo.json forwards all Worker build and type-check env vars', () => {
  const turboConfig = JSON.parse(
    fs.readFileSync(
      path.join(REPO_ROOT, 'apps/workspace-secrets/turbo.json'),
      'utf8'
    )
  );
  const required = [
    '$TURBO_EXTENDS$',
    'ADMIN_AI_PROVIDERS_ENABLED',
    'AI_BYOK_ALLOWLIST_EXPIRES_AT',
    'AI_BYOK_ENABLED',
    'AI_BYOK_WORKSPACE_ALLOWLIST',
    'PLATFORM_PROVIDER_ADMIN_HYPERDRIVE_ID',
    'PLATFORM_PROVIDER_RUNTIME_HYPERDRIVE_ID',
    'PLATFORM_PROVIDER_VERIFY_HYPERDRIVE_ID',
    'TUTURUUU_DEPLOY_ENV',
  ];
  for (const task of ['build', 'type-check']) {
    const envList = turboConfig.tasks?.[task]?.env ?? [];
    for (const key of required) {
      assert.ok(
        envList.includes(key),
        `apps/workspace-secrets/turbo.json tasks.${task}.env missing ${key}`
      );
    }
  }
});
