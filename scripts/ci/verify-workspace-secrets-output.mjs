import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readBuildOutputConfig } from './cf-worker-parity.mjs';

const SECRET_BINDINGS = [
  'PLATFORM_PROVIDER_FINGERPRINT_KEY',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_URL',
  'WORKSPACE_SECRETS_KEK_V1',
];
const DATABASE_BINDINGS = [
  'PLATFORM_PROVIDER_ADMIN_DB',
  'PLATFORM_PROVIDER_RUNTIME_DB',
  'PLATFORM_PROVIDER_VERIFY_DB',
];

export function verifyWorkspaceSecretsOutput(config, byokEnabled) {
  assert.equal(config.accountId, 'e8912e2867beecc673d171907bf09649');
  assert.equal(config.buildContext?.mode, 'production');
  assert.equal(config.buildContext?.isPreview, false);
  const worker = config.worker;
  assert.equal(worker.name, 'tuturuuu-workspace-secrets');
  assert.equal(worker.workersDev, false);
  assert.equal(worker.previewUrls, false);
  assert.ok(
    !worker.domains?.length &&
      !worker.triggers?.length &&
      !worker.routes?.length
  );
  assert.equal(worker.observability?.logs?.invocationLogs, false);

  const expected = {
    AI_BYOK_ENABLED: { type: 'text', value: byokEnabled ? 'true' : 'false' },
    AI_BYOK_WORKSPACE_ALLOWLIST: {
      type: 'text',
      value: process.env.AI_BYOK_WORKSPACE_ALLOWLIST ?? '',
    },
    AI_BYOK_ALLOWLIST_EXPIRES_AT: {
      type: 'text',
      value: process.env.AI_BYOK_ALLOWLIST_EXPIRES_AT ?? '',
    },
    PLATFORM_PROVIDER_ENVIRONMENT: { type: 'text', value: 'production' },
    WORKSPACE_SECRETS_KEK_ACTIVE_VERSION: { type: 'text', value: '1' },
  };
  for (const name of SECRET_BINDINGS) expected[name] = { type: 'secret' };
  const ids = DATABASE_BINDINGS.map((name) => {
    const id = worker.env?.[name]?.id;
    assert.ok(typeof id === 'string' && /^[0-9a-f]{32}$/u.test(id), name);
    expected[name] = { type: 'hyperdrive', id };
    return id;
  });
  assert.equal(
    new Set(ids).size,
    ids.length,
    'separate provider role bindings'
  );
  // This comparison intentionally omits payloads and IDs from failed output.
  assert.ok(
    Object.keys(worker.env ?? {}).length === Object.keys(expected).length &&
      Object.entries(expected).every(([name, binding]) => {
        const actual = worker.env?.[name];
        return (
          actual &&
          Object.keys(binding).length === Object.keys(actual).length &&
          Object.entries(binding).every(([key, value]) => actual[key] === value)
        );
      }),
    'unexpected Workspace Secrets binding configuration'
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  verifyWorkspaceSecretsOutput(
    readBuildOutputConfig(process.argv[2]),
    process.env.AI_BYOK_ENABLED === 'true'
  );
}
