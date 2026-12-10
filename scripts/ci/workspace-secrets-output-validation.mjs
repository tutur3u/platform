import assert from 'node:assert/strict';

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
const ROOT_FIELDS = new Set(['accountId', 'buildContext', 'worker']);
const WORKER_FIELDS = new Set([
  'compatibilityDate',
  'compatibilityFlags',
  'env',
  'manifest',
  'name',
  'observability',
  'previewUrls',
  'workersDev',
]);

function rejectContainerFields(value) {
  if (value === null || typeof value !== 'object') return;
  for (const [name, child] of Object.entries(value)) {
    assert.ok(!/container|docker|image/i.test(name), 'container output');
    rejectContainerFields(child);
  }
}

export function verifyWorkspaceSecretsOutput(config, byokEnabled) {
  assert.ok(
    Object.keys(config).every((name) => ROOT_FIELDS.has(name)),
    'Vault output fields'
  );
  assert.ok(
    config.accountId === 'e8912e2867beecc673d171907bf09649',
    'unexpected Workspace Secrets deployment account'
  );
  assert.equal(config.buildContext?.mode, 'production');
  assert.equal(config.buildContext?.isPreview, false);
  const worker = config.worker;
  assert.ok(
    Object.keys(worker).every((name) => WORKER_FIELDS.has(name)),
    'Vault Worker fields'
  );
  rejectContainerFields(config);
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
