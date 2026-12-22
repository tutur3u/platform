/**
 * The caller's side of the signer Worker's sign entry: the request HMAC, the
 * finalization permit and one bounded call. The Worker imports the same wire
 * form, so the two sides cannot drift. Portable: WebCrypto and `fetch` types
 * only, no Node or framework imports.
 */
import { z } from 'zod';
import { endpointSchema, samlIdSchema } from './contracts';
import { type SignInput, signInputSchema } from './signer-input';
import {
  encodeBase64Url,
  fieldsHash,
  type PermitClaims,
  permitMessage,
} from './signer-permit';

export { kidSchema, type SignInput, signInputSchema } from './signer-input';

export const SIGN_PATH = '/v1/saml/sign';
export const HEADER_TIMESTAMP = 'x-ttr-sso-timestamp';
export const HEADER_NONCE = 'x-ttr-sso-nonce';
export const HEADER_SIGNATURE = 'x-ttr-sso-signature';
export const MAX_PERMIT_LIFETIME_MS = 60_000;
/** One attempt inside the five-second issuance window. */
export const SIGN_TIMEOUT_MS = 3_500;
const MAX_REPLY_BYTES = 131_072;
const DOMAIN = 'ttr-sso-signer-request-v2';

type Bytes = Uint8Array<ArrayBuffer>;
const encoder = new TextEncoder();

/** The bytes the request HMAC covers. */
export async function canonicalRequest(input: {
  audience: string;
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  body: Bytes;
}): Promise<Bytes> {
  const bodyHash = encodeBase64Url(
    new Uint8Array(await crypto.subtle.digest('SHA-256', input.body))
  );
  return encoder.encode(
    [
      DOMAIN,
      input.audience,
      input.method,
      input.path,
      input.timestamp,
      input.nonce,
      bodyHash,
    ].join('\n')
  );
}

export function hmacKey(raw: Bytes, usage: 'sign' | 'verify') {
  return crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage]
  );
}

const token = () => encodeBase64Url(crypto.getRandomValues(new Uint8Array(24)));

/** The three request headers for one body. */
export async function signRequestHeaders(input: {
  key: Bytes;
  audience: string;
  method: string;
  path: string;
  body: Bytes;
  nowMs: number;
  nonce?: string;
}): Promise<Record<string, string>> {
  const timestamp = String(input.nowMs);
  const nonce = input.nonce ?? token();
  const signature = await crypto.subtle.sign(
    'HMAC',
    await hmacKey(input.key, 'sign'),
    await canonicalRequest({ ...input, timestamp, nonce })
  );
  return {
    [HEADER_TIMESTAMP]: timestamp,
    [HEADER_NONCE]: nonce,
    [HEADER_SIGNATURE]: encodeBase64Url(new Uint8Array(signature)),
  };
}

/** One permit over the structured input. */
export async function issuePermit(input: {
  privateKey: CryptoKey;
  audience: string;
  fields: { kid: string } & Record<string, unknown>;
  id: string;
  nowMs: number;
  lifetimeMs?: number;
}): Promise<PermitClaims & { sig: string }> {
  const claims: PermitClaims = {
    v: 2,
    aud: input.audience,
    id: input.id,
    kid: input.fields.kid,
    iat: input.nowMs,
    exp: input.nowMs + (input.lifetimeMs ?? MAX_PERMIT_LIFETIME_MS),
    fields: await fieldsHash(input.fields),
  };
  const signature = await crypto.subtle.sign(
    'Ed25519',
    input.privateKey,
    permitMessage(claims)
  );
  return { ...claims, sig: encodeBase64Url(new Uint8Array(signature)) };
}

const CODE = /^[a-z_]{1,64}$/u;
const CORRELATION_ID = /^[0-9a-f-]{36}$/u;
const replySchema = z.object({
  correlationId: z.string().regex(CORRELATION_ID),
  responseId: samlIdSchema,
  assertionId: samlIdSchema,
  samlResponse: z.base64().min(1),
  destination: endpointSchema,
  relayState: z.string().max(80).nullable(),
  expiresAt: z.iso.datetime(),
});

/** A refusal carries the Worker's error code and correlation ID only. */
export class SignerRefusal extends Error {
  constructor(
    readonly code: string,
    readonly correlationId: string
  ) {
    super(`SSO signer refused: ${code} (${correlationId})`);
    this.name = 'SignerRefusal';
  }
}

async function refusalFrom(reply: Response): Promise<SignerRefusal> {
  const body: unknown = await reply.json().catch(() => null);
  const text = (key: string, pattern: RegExp) => {
    const value =
      typeof body === 'object' && body !== null
        ? (body as Record<string, unknown>)[key]
        : undefined;
    return typeof value === 'string' && pattern.test(value) ? value : 'unknown';
  };
  return new SignerRefusal(
    text('error', CODE),
    text('correlationId', CORRELATION_ID)
  );
}

/**
 * Asks the signer for one login response. A single attempt: the Worker claims
 * the transaction once, so a retry can only be refused. The reply must be for
 * the requested destination, relay state and expiry.
 */
export async function requestSignature(
  signer: {
    binding: { fetch(request: Request): Promise<Response> };
    audience: string;
    requestKey: Bytes;
    permitKey: CryptoKey;
    timeoutMs?: number;
  },
  fields: SignInput,
  nowMs: number
) {
  const input = signInputSchema.parse(fields);
  const permit = await issuePermit({
    privateKey: signer.permitKey,
    audience: signer.audience,
    fields: input,
    id: token(),
    nowMs,
  });
  const body = encoder.encode(JSON.stringify({ input, permit }));
  const reply = await signer.binding.fetch(
    new Request(`https://sso-signer.internal${SIGN_PATH}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(await signRequestHeaders({
          key: signer.requestKey,
          audience: signer.audience,
          method: 'POST',
          path: SIGN_PATH,
          body,
          nowMs,
        })),
      },
      body,
      signal: AbortSignal.timeout(signer.timeoutMs ?? SIGN_TIMEOUT_MS),
    })
  );
  if (!reply.ok) throw await refusalFrom(reply);
  const text = await reply.text();
  if (text.length > MAX_REPLY_BYTES) {
    throw new SignerRefusal('reply_too_large', 'unknown');
  }
  const signed = replySchema.parse(JSON.parse(text));
  if (
    signed.destination !== input.profile.acsUrl ||
    (signed.relayState ?? undefined) !== input.request.relayState ||
    signed.expiresAt !== input.notOnOrAfter
  ) {
    throw new SignerRefusal('reply_mismatch', 'unknown');
  }
  return { ...signed, relayState: signed.relayState ?? undefined };
}
