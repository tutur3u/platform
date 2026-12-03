// Signing for the Hall ops endpoint (`POST <hall>/api/ops/actions`).
//
// Header `x-edufest-sentinel-assertion: v1.<unix-seconds>.<nonce>.<mac>`,
// where nonce is 16 random bytes and mac is HMAC-SHA256 over these lines
// joined by "\n", both base64url without padding:
//
//   edufest-sentinel-ops-v1
//   POST
//   <request path, including the Hall base path>
//   <kind>
//   <Idempotency-Key>
//   <sha256 hex of the exact body bytes>
//   <unix-seconds>
//   <nonce>
//
// The key is the 32 bytes that EDUFEST_SENTINEL_OPS_SECRET encodes in
// base64url. The Hall allows 60 seconds of skew and accepts each nonce once.

const encoder = new TextEncoder();
export const OPS_ASSERTION_HEADER = 'x-edufest-sentinel-assertion';
export const OPS_CONTEXT = 'edufest-sentinel-ops-v1';

function stripTrailingChar(value: string, charCode: number) {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === charCode) end -= 1;
  return value.slice(0, end);
}

export function base64url(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return stripTrailingChar(
    btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_'),
    61
  );
}

/** The 32-byte key, or null when the secret is missing or malformed. */
export function decodeOpsSecret(raw: string | undefined): Uint8Array | null {
  const value = raw?.trim() ?? '';
  if (!/^[A-Za-z0-9_-]{43}$/u.test(value)) return null;
  try {
    const binary = atob(value.replace(/-/gu, '+').replace(/_/gu, '/') + '=');
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

export async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

/**
 * A stable UUID (version 8, RFC 9562 custom) per action across slots and retries.
 */
export async function opsIdempotencyKey(actionId: string) {
  const hex = (await sha256Hex(`edufest-sentinel|${actionId}`))
    .slice(0, 32)
    .split('');
  hex[12] = '8';
  hex[16] = ((Number.parseInt(hex[16] ?? '0', 16) & 0x3) | 0x8).toString(16);
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

async function mac(key: Uint8Array, lines: string[]) {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    encoder.encode(lines.join('\n'))
  );
  return base64url(new Uint8Array(signature));
}

function canonical(input: {
  confirmOnly?: boolean;
  path: string;
  kind: string;
  idempotencyKey: string;
  bodyHash: string;
  timestamp: number;
  nonce: string;
}) {
  return [
    OPS_CONTEXT,
    input.confirmOnly ? 'CONFIRM' : 'POST',
    input.path,
    input.kind,
    input.idempotencyKey,
    input.bodyHash,
    String(input.timestamp),
    input.nonce,
  ];
}

export async function opsAssertion(input: {
  key: Uint8Array;
  confirmOnly?: boolean;
  path: string;
  kind: string;
  idempotencyKey: string;
  body: string;
  timestamp: number;
  nonce: string;
}) {
  const lines = canonical({ ...input, bodyHash: await sha256Hex(input.body) });
  return `v1.${input.timestamp}.${input.nonce}.${await mac(input.key, lines)}`;
}

export function opsNonce() {
  return base64url(crypto.getRandomValues(new Uint8Array(16)));
}

/** Reference verifier, as the Hall checks it. Used by the rehearsal stack. */
export async function verifyOpsAssertion(input: {
  key: Uint8Array;
  header: string | null;
  confirmOnly?: boolean;
  path: string;
  kind: string;
  idempotencyKey: string;
  body: string;
  nowSeconds: number;
  claimNonce: (nonce: string, expiresAtSeconds: number) => Promise<boolean>;
}): Promise<boolean> {
  const match =
    /^v1\.(\d{1,12})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/u.exec(
      input.header ?? ''
    );
  if (!match) return false;
  const [, ts, nonce, given] = match;
  if (!ts || !nonce || !given) return false;
  const timestamp = Number(ts);
  if (Math.abs(input.nowSeconds - timestamp) > 60) return false;
  const lines = canonical({
    ...input,
    bodyHash: await sha256Hex(input.body),
    timestamp,
    nonce,
  });
  const signature = Uint8Array.from(
    atob(given.replace(/-/gu, '+').replace(/_/gu, '/') + '='),
    (char) => char.charCodeAt(0)
  );
  const key = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(input.key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  if (
    base64url(signature) !== given ||
    !(await crypto.subtle.verify(
      'HMAC',
      key,
      signature,
      encoder.encode(lines.join('\n'))
    ))
  )
    return false;
  return input.claimNonce(nonce, timestamp + 61);
}

/** Joins a path onto the Hall origin, keeping its base path (`/edufest`). */
export function hallUrl(hall: URL, path: string) {
  const url = new URL(hall.href);
  url.pathname = `${stripTrailingChar(hall.pathname, 47)}${path}`;
  return url;
}
