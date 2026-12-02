import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyWorkspaceSecretsOutput } from './verify-workspace-secrets-output.mjs';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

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

test('the credentialed step verifies the Vault target before calling cf', () => {
  const workflow = fs.readFileSync(
    path.join(REPO_ROOT, '.github/workflows/workspace-secrets-cloudflare.yaml'),
    'utf8'
  );
  const publish = workflow.split('- name: Deploy the sealed Worker')[1];
  assert.ok(publish);
  const verify = publish.indexOf(
    'env -u CLOUDFLARE_API_TOKEN node ../../scripts/ci/verify-workspace-secrets-output.mjs .'
  );
  const deploy = publish.indexOf('cf deploy --prebuilt');
  assert.ok(verify >= 0 && deploy > verify);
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
