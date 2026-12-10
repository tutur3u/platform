import { bindings, defineConfig } from 'cf/config';

// tuturuuu-workspace-secrets: the only holder of the credential-tier KEK
// (apps/docs/platform/architecture/workspace-secrets-encryption.mdx). It has
// no public route: workers.dev, preview URLs and routes stay off, and callers
// reach it only through service bindings to a named entrypoint
// (`bindings.worker({ worker, exportName })`), which selects that caller's
// allowlist: WebSecrets, AdminSecrets, MeetSecrets, StorageSecrets or
// KeyStatusSecrets. WebAiKeyRevocation can only remove a workspace AI provider
// key. Not yet published; secrets are provisioned by the release authority,
// never in this file.
const adminDatabase = process.env.PLATFORM_PROVIDER_ADMIN_HYPERDRIVE_ID;
const verifyDatabase = process.env.PLATFORM_PROVIDER_VERIFY_HYPERDRIVE_ID;
// Inference claims of the current verified default; its own scoped role.
const runtimeDatabase = process.env.PLATFORM_PROVIDER_RUNTIME_HYPERDRIVE_ID;
const environment = process.env.TUTURUUU_DEPLOY_ENV;
if (
  adminDatabase ||
  verifyDatabase ||
  process.env.ADMIN_AI_PROVIDERS_ENABLED === 'true'
) {
  if (
    !adminDatabase ||
    !verifyDatabase ||
    adminDatabase === verifyDatabase ||
    !['staging', 'development', 'production'].includes(environment ?? '')
  ) {
    throw new Error(
      'Platform provider administration requires separate scoped databases and an explicit deployment environment'
    );
  }
}
if (
  runtimeDatabase &&
  (runtimeDatabase === adminDatabase ||
    runtimeDatabase === verifyDatabase ||
    !['staging', 'development', 'production'].includes(environment ?? ''))
) {
  throw new Error(
    'Platform provider inference requires its own scoped database and an explicit deployment environment'
  );
}

export default defineConfig({
  accountId: 'e8912e2867beecc673d171907bf09649',
  worker: {
    name: 'tuturuuu-workspace-secrets',
    compatibilityDate: '2026-09-28',
    compatibilityFlags: ['global_fetch_strictly_public', 'nodejs_compat'],
    entrypoint: 'src/worker.ts',
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
      headSamplingRate: 0.05,
      // Invocation logs stay off: request metadata is never logged here.
      logs: { enabled: true, headSamplingRate: 0.05, invocationLogs: false },
    },
    env: {
      PLATFORM_PROVIDER_ADMIN_DB:
        Boolean(adminDatabase) &&
        bindings.hyperdrive({
          id: adminDatabase!,
        }),
      PLATFORM_PROVIDER_VERIFY_DB:
        Boolean(verifyDatabase) &&
        bindings.hyperdrive({
          id: verifyDatabase!,
        }),
      PLATFORM_PROVIDER_RUNTIME_DB:
        Boolean(runtimeDatabase) &&
        bindings.hyperdrive({
          id: runtimeDatabase!,
        }),
      PLATFORM_PROVIDER_ENVIRONMENT: bindings.text(environment ?? ''),
      // Workspace provider keys (BYOK) serve requests only when exactly `true`.
      AI_BYOK_ENABLED: bindings.text(
        process.env.AI_BYOK_ENABLED === 'true' ? 'true' : 'false'
      ),
      AI_BYOK_WORKSPACE_ALLOWLIST: bindings.text(
        process.env.AI_BYOK_WORKSPACE_ALLOWLIST ?? ''
      ),
      AI_BYOK_ALLOWLIST_EXPIRES_AT: bindings.text(
        process.env.AI_BYOK_ALLOWLIST_EXPIRES_AT ?? ''
      ),
      PLATFORM_PROVIDER_FINGERPRINT_KEY:
        Boolean(adminDatabase) && bindings.secret(),
      SUPABASE_URL: bindings.secret(),
      SUPABASE_SECRET_KEY: bindings.secret(),
      WORKSPACE_SECRETS_KEK_ACTIVE_VERSION: bindings.text('1'),
      WORKSPACE_SECRETS_KEK_V1: bindings.secret(),
    },
  },
});
