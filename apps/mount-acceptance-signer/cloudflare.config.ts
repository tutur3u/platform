import { bindings, defineConfig, exports } from 'cf/config';

// The mount-acceptance receipt signer. Dark: no routes, no custom domains,
// no workers.dev and no preview URLs, and no CI workflow publishes it.
// Callers reach `SignerEntry` only through a service binding, or through an
// Access-gated route that a separate reviewed change adds. The two secrets
// are written by the release authority: the Ed25519 signing key (PKCS#8) and
// the dedicated caller key. With either absent, every request is refused as
// `misconfigured`. The Worker holds no Cloudflare, deploy or GitHub token and
// never makes an outbound request: the caller supplies the deployment and
// version ids, and the publish verifier re-reads them live.
export default defineConfig({
  accountId: 'e8912e2867beecc673d171907bf09649',
  worker: {
    name: 'tuturuuu-mount-acceptance-signer',
    compatibilityDate: '2026-09-28',
    entrypoint: 'src/worker.ts',
    workersDev: false,
    previewUrls: false,
    // Signing is one HMAC, one Ed25519 signature and a few SQLite rows. The
    // subrequest budget covers the ledger object calls only: there is no
    // fetch, no retry and no queue.
    limits: { cpuMs: 30, subrequests: 4 },
    // Console logs carry a correlation ID and an outcome class only.
    // Invocation logs stay off: they would record request metadata.
    observability: {
      enabled: true,
      headSamplingRate: 1,
      logs: { enabled: true, headSamplingRate: 1, invocationLogs: false },
    },
    env: {
      // PKCS#8 PEM of the Ed25519 key whose SPKI fingerprint is pinned in
      // scripts/ci/web-mount-serving.mjs.
      MOUNT_ACCEPTANCE_SIGNING_KEY: bindings.secret(),
      // Dedicated caller credential: 32 bytes as base64url, or JSON
      // `{"current":"<key>","previous":"<key>"}` during a rotation.
      MOUNT_ACCEPTANCE_CALLER_KEY: bindings.secret(),
      SIGNER_LEDGER: bindings.durableObject({
        worker: 'tuturuuu-mount-acceptance-signer',
        exportName: 'SignerLedger',
      }),
    },
    exports: {
      SignerLedger: exports.durableObject({ storage: 'sqlite' }),
    },
  },
});
