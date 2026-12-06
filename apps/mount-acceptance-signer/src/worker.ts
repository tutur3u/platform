/**
 * `tuturuuu-mount-acceptance-signer`: signs the signed-in mount acceptance
 * receipts that scripts/ci/web-mount-serving.mjs verifies. It has no public
 * ingress: no routes, no workers.dev and no preview URLs; the default handler
 * answers 404 to everything. Callers reach it only through a service binding
 * to `SignerEntry` (HMAC-authenticated `POST /v1/mount-acceptance/sign`), or
 * through an Access-gated route that a separate reviewed change adds.
 * Deployment is held: no CI workflow publishes it. The Worker holds the
 * signing key and the caller key only, and makes no outbound request.
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import { parseKeySet } from './key-set';
import { ledgerStub } from './objects';
import { createSignHandler, refusal } from './sign-handler';
import { importSigningKey } from './signing-key';

export { SignerLedger } from './objects';

export interface Env {
  SIGNER_LEDGER: DurableObjectNamespace<import('./objects').SignerLedger>;
  MOUNT_ACCEPTANCE_SIGNING_KEY?: string;
  MOUNT_ACCEPTANCE_CALLER_KEY?: string;
}

// Isolate state: the parsed caller keys and the imported signing key, keyed
// by the raw secret values.
let callerFor: { raw: unknown; keys: ReturnType<typeof parseKeySet> } | null =
  null;
let signingFor: { raw: unknown; key: Promise<CryptoKey | null> } | null = null;

function callerKeys(env: Env) {
  const raw = env.MOUNT_ACCEPTANCE_CALLER_KEY;
  if (callerFor !== null && callerFor.raw === raw) return callerFor.keys;
  const keys = parseKeySet(raw);
  callerFor = { raw, keys };
  return keys;
}

function signingKey(env: Env) {
  const raw = env.MOUNT_ACCEPTANCE_SIGNING_KEY;
  if (signingFor !== null && signingFor.raw === raw) return signingFor.key;
  const key = importSigningKey(raw);
  signingFor = { raw, key };
  return key;
}

/** The QA runner's entry: sign one acceptance receipt. */
export class SignerEntry extends WorkerEntrypoint<Env> {
  fetch(request: Request) {
    const env = this.env;
    try {
      return createSignHandler({
        now: () => Date.now(),
        correlationId: () => crypto.randomUUID(),
        randomBytes: () => crypto.getRandomValues(new Uint8Array(16)),
        callerKeys: () => callerKeys(env),
        signingKey: () => signingKey(env),
        ledger: { admit: (runId) => ledgerStub(env).admit(runId) },
      })(request);
    } catch {
      return refusal('misconfigured', crypto.randomUUID());
    }
  }
}

export default {
  async fetch(): Promise<Response> {
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
