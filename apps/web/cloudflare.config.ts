import { bindings, defineConfig, defineWorker } from 'cf/config';

// Route-free vinext Worker for apps/web: the whole app, or one route family
// from cloudflare/vinext/families.json when WEB_VINEXT_FAMILY is set. It has
// no workers.dev or preview URL; traffic can only reach it through an explicit
// gateway binding.
const family = process.env.WEB_VINEXT_FAMILY?.trim();
const byokEnabled = process.env.AI_BYOK_ENABLED === 'true';
const providerAdminEnabled = process.env.ADMIN_AI_PROVIDERS_ENABLED === 'true';
// Sticky: set at the first key rollout and left on when the flags go off.
const keyRevokeBindingEnabled =
  process.env.AI_BYOK_REVOKE_BINDING_ENABLED === 'true';
// Sticky: set before the first SAML release and left on afterwards, because the
// hosted publisher refuses a build that would remove these bindings.
// SSO_SAML_ENABLED alone turns sign-in on and off.
const ssoBindingsEnabled = process.env.SSO_SIGNER_BINDING_ENABLED === 'true';
const servesSso =
  ssoBindingsEnabled &&
  (!family || family === 'api-core' || family === 'public-auth');
// build-family.sh sets the build commit; the service-worker URL uses it as
// its cache-buster.
const deploymentStamp = process.env.PLATFORM_DEPLOYMENT_STAMP?.trim();
// Cache-disabled Hyperdrive configuration for published credits. It logs in as
// `credits_reader` and verifies the Supabase pooler with verify-full. Without
// an id no Worker gets the binding and the credits route answers 503.
const creditsHyperdriveId = process.env.CREDITS_HYPERDRIVE_ID?.trim();
if (creditsHyperdriveId && !/^[0-9a-f]{32}$/u.test(creditsHyperdriveId)) {
  throw new Error('CREDITS_HYPERDRIVE_ID is not a Hyperdrive id');
}

// SAML sign-in: api-core serves the SSO API and calls the signer; public-auth
// renders the consent page. scripts/ci/web-sso-bindings.mjs admits exactly
// these names, and the values come from the protected publish environment.
const ssoSecrets = ['SSO_SAML_TRANSACTION_SECRET'];
const ssoSignerSecrets = ['SSO_SIGNER_REQUEST_KEY', 'SSO_SIGNER_PERMIT_KEY'];
// Names only. Values come from deployment secrets, or `.dev.vars` locally.
const runtimeVariables = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'SUPABASE_URL',
  'SUPABASE_SECRET_KEY',
  'ROOT_WORKSPACE_ID',
  'TUTURUUU_DEPLOY_ENV',
  'TUTURUUU_APP_COORDINATION_SECRET',
  'ABUSE_GUARD_KEY_PEPPER',
] as const;

export default defineConfig({
  worker: defineWorker({
    name: family ? `tuturuuu-web-vinext-${family}` : 'tuturuuu-web-vinext',
    entrypoint: './cloudflare/vinext/worker-entry.ts',
    compatibilityDate: '2026-11-21',
    // Same-zone fetches (for example rewrites to calendar.tuturuuu.com or
    // server calls to tuturuuu.com) must run through the public path so
    // zone Worker routes apply instead of reaching the DNS origin.
    compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
    workersDev: false,
    previewUrls: false,
    // The API families call the Gemini API, which rejects requests from
    // unsupported locations such as Hong Kong, the edge most Vietnamese
    // traffic reaches. Running them in Singapore keeps that egress in a
    // supported region and beside the Supabase database.
    ...(!family || family.startsWith('api-')
      ? { placement: { region: 'aws:ap-southeast-1' } }
      : {}),
    // Every request and its console output stay queryable in Workers Logs;
    // a deploy applies this, so it is not lost on redeploy.
    observability: {
      enabled: true,
      headSamplingRate: 1,
      logs: { enabled: true, headSamplingRate: 1, invocationLogs: true },
    },
    assets: {
      htmlHandling: 'none',
      notFoundHandling: 'none',
      runWorkerFirst: [
        '/*',
        '!/_next/static/*',
        '!/*/_next/static/*',
        // Family client assets (assetPrefix /_f/<id>).
        '!/_f/*/_next/static/*',
      ],
    },
    env: {
      ASSETS: bindings.assets(),
      // Cloudflare Images for the ImageTransformer (profile media, feedback
      // images, external project assets).
      IMAGES: bindings.images(),
      // Abuse-guard, rate-limit and native-integrity state (no Redis client).
      ABUSE_GUARD: bindings.worker({
        worker: 'tuturuuu-abuse-guard',
        exportName: 'AbuseGuardEntrypoint',
      }),
      // api-core serves the refresh routes (CLI, cross-app session and app
      // token exchange) that consume refresh tokens through the fail-closed
      // `replay` family, and the Live token routes whose mint admission is the
      // `live` family. These Workers have no Redis client, so an unassigned
      // `live` family refuses every Live mint. It and the unsplit Worker
      // assign both families.
      ABUSE_GUARD_FAMILIES: bindings.text(
        !family || family === 'api-core'
          ? 'proxy,ratelimit,integrity,replay,live'
          : 'proxy,ratelimit,integrity'
      ),
      // Cron Control has no public ingress. api-core serves Mastermind Ship's
      // Check now and relays it over this binding; Cron Control still checks
      // the MASTERMIND_SHIP_CHECK_TOKEN bearer.
      CRON_CONTROL:
        (!family || family === 'api-core') &&
        bindings.worker({ worker: 'tuturuuu-cron-control' }),
      // api-core serves the public credits route, the only reader.
      CREDITS_HYPERDRIVE:
        Boolean(creditsHyperdriveId) &&
        (!family || family === 'api-core') &&
        bindings.hyperdrive({ id: creditsHyperdriveId! }),
      // Key administration and the broker used by Web shared chat.
      WORKSPACE_SECRETS:
        (byokEnabled || providerAdminEnabled) &&
        (!family || family === 'api-core') &&
        bindings.worker({
          worker: 'tuturuuu-workspace-secrets',
          exportName: 'WebSecrets',
        }),
      // Removes a stored workspace key and can do nothing else. The sticky
      // variable keeps it bound with both flags off; with all three off the
      // binding set is the same as a build without workspace keys.
      WORKSPACE_AI_KEY_REVOKE:
        (byokEnabled || providerAdminEnabled || keyRevokeBindingEnabled) &&
        (!family || family === 'api-core') &&
        bindings.worker({
          worker: 'tuturuuu-workspace-secrets',
          exportName: 'WebAiKeyRevocation',
        }),
      // Workspace AI provider keys (BYOK) settings; the secrets Worker has
      // its own flag and refuses BYOK while that one is off.
      AI_BYOK_ENABLED: byokEnabled && bindings.text('true'),
      AI_BYOK_WORKSPACE_ALLOWLIST:
        byokEnabled &&
        bindings.text(process.env.AI_BYOK_WORKSPACE_ALLOWLIST ?? ''),
      AI_BYOK_ALLOWLIST_EXPIRES_AT:
        byokEnabled &&
        bindings.text(process.env.AI_BYOK_ALLOWLIST_EXPIRES_AT ?? ''),
      ADMIN_AI_PROVIDERS_ENABLED: bindings.text(
        providerAdminEnabled ? 'true' : 'false'
      ),
      PLATFORM_PROVIDER_ADMIN:
        providerAdminEnabled &&
        (!family || family === 'api-ops') &&
        bindings.worker({
          worker: 'tuturuuu-workspace-secrets',
          exportName: 'PlatformProviderAdmin',
        }),
      // Private per-user ChatGPT credential stores for the api-ops routes
      // under /api/ai/chatgpt and /api/v1/users/chatgpt.
      CHATGPT_FILES:
        (!family || family === 'api-ops') &&
        bindings.r2({ name: 'tuturuuu-web-chatgpt-files' }),
      MEET_CLASSROOM_LIMITS_ENABLED: bindings.text('true'),
      MEET_PAID_TIER_HOSTING_ENABLED: bindings.text('true'),
      NATIVE_INTEGRITY_STORE: bindings.text('abuse-guard'),
      APP_COORDINATION_TOKEN_DISABLE_SUPABASE_FALLBACK: bindings.text('1'),
      // Client IP comes only from cf-connecting-ip.
      TRUSTED_PROXY: bindings.text('cloudflare'),
      TUTURUUU_SERVICE_NAME: bindings.text(
        family ? `web-vinext-${family}` : 'web-vinext'
      ),
      SSO_SIGNER:
        ssoBindingsEnabled &&
        (!family || family === 'api-core') &&
        bindings.worker({
          worker: 'tuturuuu-sso-signer',
          exportName: 'SignerEntry',
        }),
      SSO_SAML_ENABLED:
        servesSso &&
        bindings.text(
          process.env.SSO_SAML_ENABLED === 'true' ? 'true' : 'false'
        ),
      SSO_SAML_ORIGIN: servesSso && bindings.text('https://tuturuuu.com/'),
      // Public fingerprints. Only a certificate listed here is ever published
      // or used, whatever a workspace manager registers.
      SSO_SAML_TRUSTED_CERTIFICATES:
        servesSso &&
        bindings.text(process.env.SSO_SAML_TRUSTED_CERTIFICATES ?? ''),
      TUTURUUU_WEB_ACTIVE_MOUNTS: process.env
        .NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS
        ? bindings.text(process.env.NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS)
        : false,
      PLATFORM_DEPLOYMENT_STAMP: deploymentStamp
        ? bindings.text(deploymentStamp)
        : false,
      ...Object.fromEntries(
        [
          ...runtimeVariables,
          ...(!family || family === 'api-core'
            ? ['MEET_REALTIME_TOKEN_SECRET']
            : []),
          ...(servesSso ? ssoSecrets : []),
          ...(servesSso && family !== 'public-auth' ? ssoSignerSecrets : []),
        ].map((name) => [name, bindings.secret()])
      ),
    },
  }),
});
