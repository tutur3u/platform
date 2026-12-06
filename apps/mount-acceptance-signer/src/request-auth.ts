/**
 * Caller authentication: HMAC-SHA256, with the dedicated caller key, over a
 * fixed audience, the method, path, timestamp and the SHA-256 of the body,
 * never a static bearer. The comparison is WebCrypto `verify`, which is
 * constant time, and every key in the set is tried so the time taken does
 * not reveal which slot matched. The timestamp may differ from the Worker
 * clock by at most 60 seconds. A captured request cannot be replayed to get
 * a second signature: the QA run id it carries is claimed once in the ledger.
 * Modeled on apps/sso-signer/src/request-auth.ts.
 */
import {
  type Bytes,
  decodeBase64Url,
  encodeBase64Url,
  type KeySet,
  keysOf,
} from './key-set';

export const MAX_CLOCK_SKEW_MS = 60_000;
export const HEADER_TIMESTAMP = 'x-ttr-mount-timestamp';
export const HEADER_SIGNATURE = 'x-ttr-mount-signature';
const DOMAIN = 'ttr-mount-acceptance-signer-request-v1';
const AUDIENCE = 'tuturuuu-mount-acceptance-signer';
const TIMESTAMP_TEXT = /^[1-9][0-9]{12}$/u;

export type RequestAuthResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; error: 'unauthenticated' | 'misconfigured' }>;

const encoder = new TextEncoder();

async function sha256(bytes: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

async function canonicalRequest(input: {
  method: string;
  path: string;
  timestamp: string;
  body: Bytes;
}): Promise<Bytes> {
  const bodyHash = encodeBase64Url(await sha256(input.body));
  return encoder.encode(
    [
      DOMAIN,
      AUDIENCE,
      input.method,
      input.path,
      input.timestamp,
      bodyHash,
    ].join('\n')
  );
}

function hmacKey(raw: Bytes, usage: 'sign' | 'verify') {
  return crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage]
  );
}

/** Caller-side helper: the two request headers for one body. */
export async function signRequestHeaders(input: {
  key: Bytes;
  method: string;
  path: string;
  body: Bytes;
  nowMs: number;
}): Promise<Record<string, string>> {
  const timestamp = String(input.nowMs);
  const signature = await crypto.subtle.sign(
    'HMAC',
    await hmacKey(input.key, 'sign'),
    await canonicalRequest({ ...input, timestamp })
  );
  return {
    [HEADER_TIMESTAMP]: timestamp,
    [HEADER_SIGNATURE]: encodeBase64Url(new Uint8Array(signature)),
  };
}

export async function verifyRequestAuth(input: {
  method: string;
  path: string;
  headers: Headers;
  body: Bytes;
  keys: KeySet | null;
  nowMs: number;
}): Promise<RequestAuthResult> {
  if (!input.keys) return { ok: false, error: 'misconfigured' };
  const timestamp = input.headers.get(HEADER_TIMESTAMP) ?? '';
  const signature = decodeBase64Url(input.headers.get(HEADER_SIGNATURE), 32);
  if (!TIMESTAMP_TEXT.test(timestamp) || signature?.length !== 32) {
    return { ok: false, error: 'unauthenticated' };
  }
  if (Math.abs(input.nowMs - Number(timestamp)) > MAX_CLOCK_SKEW_MS) {
    return { ok: false, error: 'unauthenticated' };
  }
  const message = await canonicalRequest({ ...input, timestamp });
  let matched = false;
  for (const key of keysOf(input.keys)) {
    const valid = await crypto.subtle.verify(
      'HMAC',
      await hmacKey(key, 'verify'),
      signature,
      message
    );
    matched ||= valid;
  }
  return matched ? { ok: true } : { ok: false, error: 'unauthenticated' };
}
