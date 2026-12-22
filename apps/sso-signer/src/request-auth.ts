/**
 * Request authentication for the sign entry: HMAC-SHA256 over the
 * audience (the signer environment, `SSO_SIGNER_ENV`), the method, path,
 * timestamp, a single-use nonce and the SHA-256 of the body, never a static
 * bearer. A request signed for another environment never verifies, even
 * if an operator reused a key across environments. The timestamp may differ from the Worker clock by at most
 * 60 seconds; the nonce is then claimed once in `SignerReplay`, so a replay
 * to another isolate or region is still refused. The canonical form and the
 * caller's half live in `@tuturuuu/sso/signer-client`.
 */
import {
  canonicalRequest,
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  hmacKey,
} from '@tuturuuu/sso/signer-client';
import { type Bytes, decodeBase64Url, type KeySet, keysOf } from './key-set';

export {
  canonicalRequest,
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  signRequestHeaders,
} from '@tuturuuu/sso/signer-client';

export const MAX_CLOCK_SKEW_MS = 60_000;
const NONCE_TEXT = /^[A-Za-z0-9_-]{22,43}$/u;
const TIMESTAMP_TEXT = /^[1-9][0-9]{12}$/u;

export type RequestAuthResult =
  | Readonly<{ ok: true; nonce: string; timestampMs: number }>
  | Readonly<{ ok: false; error: 'unauthenticated' | 'misconfigured' }>;

/** Verifies the headers in constant time (WebCrypto `verify`). */
export async function verifyRequestAuth(input: {
  /** This deployment's `SSO_SIGNER_ENV`; null refuses as misconfigured. */
  audience: string | null;
  method: string;
  path: string;
  headers: Headers;
  body: Bytes;
  keys: KeySet | null;
  nowMs: number;
}): Promise<RequestAuthResult> {
  const audience = input.audience;
  if (!input.keys || !audience) return { ok: false, error: 'misconfigured' };
  const timestamp = input.headers.get(HEADER_TIMESTAMP) ?? '';
  const nonce = input.headers.get(HEADER_NONCE) ?? '';
  const signature = decodeBase64Url(input.headers.get(HEADER_SIGNATURE), 32);
  if (
    !TIMESTAMP_TEXT.test(timestamp) ||
    !NONCE_TEXT.test(nonce) ||
    signature?.length !== 32
  ) {
    return { ok: false, error: 'unauthenticated' };
  }
  const timestampMs = Number(timestamp);
  if (Math.abs(input.nowMs - timestampMs) > MAX_CLOCK_SKEW_MS) {
    return { ok: false, error: 'unauthenticated' };
  }
  const message = await canonicalRequest({
    ...input,
    audience,
    timestamp,
    nonce,
  });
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
  return matched
    ? { ok: true, nonce, timestampMs }
    : { ok: false, error: 'unauthenticated' };
}
