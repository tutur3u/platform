// Callers prove who they are with the short-lived token GitHub signs for one
// job. The Worker stores no shared credential and derives every storage name
// from verified claims, so a caller cannot choose its key. Only the main
// upload job has an identity here. Pull requests use GitHub's signed copy.

export const HOST = 'cache.tuturuuu.com';

const ISSUER = 'https://token.actions.githubusercontent.com';
export const JWKS_URL = `${ISSUER}/.well-known/jwks`;
const REPOSITORY = 'tutur3u/platform';
const REPOSITORY_ID = '536896722';
const OWNER_ID = '107694301';

const SKEW_SECONDS = 30;
const MAX_AGE_SECONDS = 10 * 60;
const MAX_TOKEN_LENGTH = 8192;
const KEYS_FRESH_MS = 10 * 60_000;
// A key GitHub withdrew stops working within this time even when GitHub's key
// list cannot be fetched.
const KEYS_EXPIRE_MS = 60 * 60_000;
const REFETCH_MS = 60_000;
const MAX_KEY_LIST_BYTES = 64 * 1024;

// Each stored family belongs to exactly one workflow file.
export const FAMILIES = { 'type-check': 'type-check.yaml' } as const;
export type Family = keyof typeof FAMILIES;

export function isFamily(value: unknown): value is Family {
  return typeof value === 'string' && Object.hasOwn(FAMILIES, value);
}

export type KeySource = (kid: string) => Promise<JsonWebKey | null>;

export async function fetchKeyList(url = JWKS_URL): Promise<unknown> {
  const response = await fetch(url, {
    // Workers know no 'error' mode. A redirect is not ok and is refused below.
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('key_list_unavailable');
  const text = await response.text();
  if (text.length > MAX_KEY_LIST_BYTES) throw new Error('key_list_too_large');
  return JSON.parse(text);
}

// One list per isolate and at most one fetch a minute, whatever key ids
// callers invent.
export function createKeySource(
  fetchList: () => Promise<unknown> = () => fetchKeyList(),
  now: () => number = Date.now
): KeySource {
  let keys = new Map<string, JsonWebKey>();
  let fetchedAt = Number.NEGATIVE_INFINITY;
  let triedAt = Number.NEGATIVE_INFINITY;
  let pending: Promise<void> | null = null;

  async function refresh() {
    triedAt = now();
    try {
      const body = (await fetchList()) as { keys?: unknown } | null;
      if (!Array.isArray(body?.keys)) return;
      const next = new Map<string, JsonWebKey>();
      for (const key of body.keys as (JsonWebKey & { kid?: unknown })[]) {
        if (typeof key?.kid === 'string' && key.kty === 'RSA')
          next.set(key.kid, key);
      }
      keys = next;
      fetchedAt = now();
    } catch {
      console.warn('Key list refresh failed');
    }
  }

  return async (kid) => {
    const stale = now() - fetchedAt > KEYS_FRESH_MS;
    if ((stale || !keys.has(kid)) && now() - triedAt > REFETCH_MS)
      pending ??= refresh().finally(() => {
        pending = null;
      });
    if (pending) await pending;
    if (now() - fetchedAt > KEYS_EXPIRE_MS) return null;
    return keys.get(kid) ?? null;
  };
}

export function decodeBytes(segment: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) throw new Error('malformed');
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function decodeObject(segment: string): Record<string, unknown> {
  const value: unknown = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(decodeBytes(segment))
  );
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('malformed');
  return value as Record<string, unknown>;
}

function isMainUpload(claims: Record<string, unknown>, family: Family) {
  const workflow = `${REPOSITORY}/.github/workflows/${FAMILIES[family]}@refs/heads/main`;
  return (
    claims.repository === REPOSITORY &&
    claims.repository_id === REPOSITORY_ID &&
    claims.repository_owner_id === OWNER_ID &&
    claims.runner_environment === 'github-hosted' &&
    claims.workflow_ref === workflow &&
    claims.job_workflow_ref === workflow &&
    claims.event_name === 'push' &&
    claims.ref === 'refs/heads/main' &&
    claims.run_attempt === '1' &&
    claims.environment === 'turbo-cache-main'
  );
}

function matchesTime(claims: Record<string, unknown>, now: number) {
  const { exp, nbf, iat } = claims;
  return (
    Number.isSafeInteger(exp) &&
    Number.isSafeInteger(nbf) &&
    Number.isSafeInteger(iat) &&
    (exp as number) > now - SKEW_SECONDS &&
    (nbf as number) <= now + SKEW_SECONDS &&
    (iat as number) <= now + SKEW_SECONDS &&
    now - (iat as number) <= MAX_AGE_SECONDS
  );
}

// Returns the main run that calls, or null.
export async function identify(
  header: string | null,
  family: Family,
  keys: KeySource,
  now: Date
): Promise<number | null> {
  const token = /^Bearer ([\w.-]+)$/.exec(header ?? '')?.[1];
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const [head, body, signature] = parts;
    const { alg, kid } = decodeObject(head);
    if (alg !== 'RS256' || typeof kid !== 'string' || kid.length > 256)
      return null;
    // The claims are compared before the key list or any signature work, so an
    // unrelated token costs neither. They are trusted only after verification.
    const claims = decodeObject(body);
    if (
      claims.iss !== ISSUER ||
      claims.aud !== `https://${HOST}` ||
      typeof claims.run_id !== 'string' ||
      !/^[1-9]\d{0,14}$/.test(claims.run_id) ||
      !matchesTime(claims, Math.floor(now.getTime() / 1000)) ||
      !isMainUpload(claims, family)
    )
      return null;
    const jwk = await keys(kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      decodeBytes(signature),
      new TextEncoder().encode(`${head}.${body}`)
    );
    return valid ? Number(claims.run_id) : null;
  } catch {
    return null;
  }
}
