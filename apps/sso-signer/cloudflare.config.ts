import { bindings, defineConfig, exports } from 'cf/config';

// The SSO identity provider's signer Worker. It has no routes, no custom
// domains, no workers.dev and no preview URLs; callers reach it only through
// service bindings to `SignerEntry` and `ControlEntry`.
//
// Every value below comes from the build environment, and an unset one ships
// empty, which refuses every sign request. `sso-signer-cloudflare.yaml` sets
// them from repository variables, and `scripts/ci/verify-sso-signer-output.mjs`
// checks the emitted values before a publish. None of them is a secret.
//
// Secrets are only named here. The publish job sends the request and control
// keys. A private signing key never passes through CI: the release authority
// writes `SSO_SIGNING_KEY_<KID>` to the Worker directly, and Cloudflare
// refuses a version whose key map names a key that is not there.
const text = (name: string) => bindings.text(process.env[name] ?? '');

/** One required secret per kid in the key map (see `signingKeySecretName`). */
function signingKeys(keyMap: string | undefined) {
  if (!keyMap) return {};
  return Object.fromEntries(
    Object.keys(JSON.parse(keyMap)).map((kid) => [
      `SSO_SIGNING_KEY_${kid.toUpperCase().replaceAll('-', '_')}`,
      bindings.secret(),
    ])
  );
}

export default defineConfig({
  accountId: 'e8912e2867beecc673d171907bf09649',
  worker: {
    name: 'tuturuuu-sso-signer',
    compatibilityDate: '2026-09-28',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: 'src/worker.ts',
    workersDev: false,
    previewUrls: false,
    // Console logs carry a correlation ID and an outcome code only.
    // Invocation logs stay off: they would record request metadata, and the
    // sign request's headers carry the nonce and the request signature.
    observability: {
      enabled: true,
      headSamplingRate: 1,
      logs: { enabled: true, headSamplingRate: 1, invocationLogs: false },
    },
    env: {
      // `production` on the deployed Worker (there is no staging signer). It names the Durable Objects and is the
      // audience every request HMAC and permit must carry; empty refuses
      // every call as `misconfigured`.
      SSO_SIGNER_ENV: text('SSO_SIGNER_ENV'),
      // Break-glass minimum fence mode; empty is `running`, any other value
      // but `running` is `stopped`.
      SSO_SIGNER_FENCE_FLOOR: text('SSO_SIGNER_FENCE_FLOOR'),
      // Empty uses the default in src/budget-store.ts.
      SSO_SIGNER_DAILY_BUDGET: text('SSO_SIGNER_DAILY_BUDGET'),
      // JSON `{ "<kid>": { client, protocol, certificate, entityId,
      // idpEntityId, acsUrls, emailDomains } }`: the SP and IdP entity IDs, the
      // exact ACS URLs and the exact email domains; empty refuses.
      SSO_SIGNER_KEYS: text('SSO_SIGNER_KEYS'),
      // The finalization permit's Ed25519 public key(s); empty refuses.
      SSO_SIGNER_PERMIT_PUBLIC_KEY: text('SSO_SIGNER_PERMIT_PUBLIC_KEY'),
      // `database` confirms each transaction through `SSO_SIGNER_DB`; empty
      // (or anything else) refuses every request.
      SSO_SIGNER_TRANSACTION_CHECK: text('SSO_SIGNER_TRANSACTION_CHECK'),
      // Hyperdrive to Postgres as the NOLOGIN-by-default role `sso_signer`,
      // which can only execute public.sso_signer_confirm_transaction. The
      // zero id names no configuration and is never published.
      SSO_SIGNER_DB: bindings.hyperdrive({
        id: process.env.SSO_SIGNER_HYPERDRIVE_ID || '0'.repeat(32),
      }),
      SSO_SIGNER_REQUEST_KEY: bindings.secret(),
      SSO_SIGNER_CONTROL_KEY: bindings.secret(),
      ...signingKeys(process.env.SSO_SIGNER_KEYS),
      SIGNER_CONTROL: bindings.durableObject({
        worker: 'tuturuuu-sso-signer',
        exportName: 'SignerControl',
      }),
      SIGNER_BUDGET: bindings.durableObject({
        worker: 'tuturuuu-sso-signer',
        exportName: 'SignerBudget',
      }),
      SIGNER_REPLAY: bindings.durableObject({
        worker: 'tuturuuu-sso-signer',
        exportName: 'SignerReplay',
      }),
    },
    exports: {
      SignerControl: exports.durableObject({ storage: 'sqlite' }),
      SignerBudget: exports.durableObject({ storage: 'sqlite' }),
      SignerReplay: exports.durableObject({ storage: 'sqlite' }),
    },
  },
});
