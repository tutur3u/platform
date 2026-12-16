// Authentication, key-import, narrowed installation token minting, and HTTP
// error classification for Job 2 (release-tagger) using Node.js built-ins only.
// - Imports PKCS#8 private key non-extractable, enforces narrow permission
//   self-check (no `workflows`, no extra perms), mints per-call 1h tokens
//   (`contents:write` OR `actions:write` ONLY) scoped to `platform`.
// - Classifies GitHub 403 secondary rate limits and workflow-file refusals
//   separately from explicit auth/permission errors so non-auth failures never
//   trip the fleet stop fence.
import assert from 'node:assert/strict';

export const GITHUB_API = 'https://api.github.com';
export const REPO_NAME = 'platform';
export const MAIN_FOLLOW_AUDIENCE = 'tuturuuu-main-follow';

const ALLOWED_PERMISSIONS = new Set(['contents', 'actions', 'metadata']);
const SECONDARY_RATE_LIMIT_RE =
  /secondary rate limit|rate limit exceeded|abuse detection/iu;
const EXPLICIT_AUTH_DENIED_RE =
  /resource not accessible by integration|must have .* permission|bad credentials|not authorized|forbidden by integration|integration not allowed/iu;

export class TokenMintError extends Error {
  constructor(
    message,
    { status = 0, rateLimited = false, retryAfterMs, authFailure = false } = {}
  ) {
    super(message);
    this.name = 'TokenMintError';
    this.status = status;
    this.rateLimited = rateLimited;
    this.retryAfterMs = retryAfterMs;
    this.authFailure = authFailure;
  }
}

function derLength(length) {
  if (length < 0x80) return new Uint8Array([length]);
  const bytes = [];
  let rem = length;
  while (rem > 0) {
    bytes.unshift(rem & 0xff);
    rem >>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function derWrap(tag, content) {
  const len = derLength(content.byteLength);
  const out = new Uint8Array(1 + len.byteLength + content.byteLength);
  out[0] = tag;
  out.set(len, 1);
  out.set(content, 1 + len.byteLength);
  return out;
}

export function pkcs1ToPkcs8Der(pkcs1Der) {
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const algorithmId = new Uint8Array([
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01,
    0x01, 0x05, 0x00,
  ]);
  const privOctet = derWrap(0x04, pkcs1Der);
  const body = new Uint8Array(
    version.byteLength + algorithmId.byteLength + privOctet.byteLength
  );
  body.set(version, 0);
  body.set(algorithmId, version.byteLength);
  body.set(privOctet, version.byteLength + algorithmId.byteLength);
  return derWrap(0x30, body);
}

const PEM_FENCE = '-'.repeat(5);
const PEM_PKCS8_LABEL = ['PRIVATE', 'KEY'].join(' ');
const PEM_PKCS1_LABEL = ['RSA', 'PRIVATE', 'KEY'].join(' ');

function makePemRegex(label) {
  const begin = `${PEM_FENCE}BEGIN ${label}${PEM_FENCE}`;
  const end = `${PEM_FENCE}END ${label}${PEM_FENCE}`;
  return new RegExp(`^${begin}([\\s\\S]+?)${end}$`, 'u');
}

const PKCS8_PEM_RE = makePemRegex(PEM_PKCS8_LABEL);
const PKCS1_PEM_RE = makePemRegex(PEM_PKCS1_LABEL);

export function pemToPkcs8Der(pem) {
  const normalized = String(pem ?? '')
    .replace(/\\n/g, '\n')
    .trim();
  const pkcs8 = PKCS8_PEM_RE.exec(normalized);
  const pkcs1 = PKCS1_PEM_RE.exec(normalized);
  const b64 = (pkcs8?.[1] ?? pkcs1?.[1] ?? '').replace(/\s+/g, '');
  if (!b64) throw new Error('Unsupported or malformed RSA private key PEM');
  const der = Uint8Array.from(Buffer.from(b64, 'base64'));
  return pkcs8 ? der : pkcs1ToPkcs8Der(der);
}

function base64Url(bytes) {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/u, '');
}

export async function signAppJwt(appId, privateKeyPem, nowSeconds) {
  const header = base64Url(
    new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  );
  const payload = base64Url(
    new TextEncoder().encode(
      JSON.stringify({
        iss: appId,
        iat: nowSeconds - 30,
        exp: nowSeconds + 9 * 60,
      })
    )
  );
  const pkcs8 = pemToPkcs8Der(privateKeyPem);
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pkcs8,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const input = `${header}.${payload}`;
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(input)
  );
  return `${input}.${base64Url(new Uint8Array(sig))}`;
}

export function assertNarrowInstallationPermissions(permissions) {
  assert.ok(
    permissions &&
      typeof permissions === 'object' &&
      !Array.isArray(permissions),
    'Missing installation permissions map'
  );
  for (const [perm, level] of Object.entries(permissions)) {
    if (level === undefined || level === null) continue;
    assert.notEqual(
      perm,
      'workflows',
      'Forbidden workflows permission granted to release-tagger'
    );
    assert.ok(
      ALLOWED_PERMISSIONS.has(perm),
      `Forbidden extra permission granted to release-tagger: ${perm}`
    );
  }
}

export function isWorkflowPermissionRefusal(status, parsed) {
  if (status !== 403 && status !== 422) return false;
  const msg = String(parsed?.message ?? '').toLowerCase();
  return (
    msg.includes('workflows') &&
    (msg.includes('permission') || msg.includes('.github/workflows'))
  );
}

export function isRateLimitedResponse(status, headers, parsed) {
  if (status === 429) return true;
  if (status !== 403) return false;
  const remaining = headers?.get?.('x-ratelimit-remaining');
  const retryAfter = headers?.get?.('retry-after');
  if (remaining === '0' || Boolean(retryAfter)) return true;
  return SECONDARY_RATE_LIMIT_RE.test(String(parsed?.message ?? ''));
}

export function isExplicitPermissionDenied(status, parsed) {
  if (status !== 403) return false;
  if (isWorkflowPermissionRefusal(status, parsed)) return false;
  const msg = String(parsed?.message ?? '');
  if (SECONDARY_RATE_LIMIT_RE.test(msg)) return false;
  return EXPLICIT_AUTH_DENIED_RE.test(msg);
}

export function parseRetryAfterMs(headers) {
  const raw = headers?.get?.('retry-after');
  if (!raw) return 180_000;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(15 * 60_000, Math.max(60_000, seconds * 1000))
    : 180_000;
}

export async function mintNarrowToken({
  appId,
  installationId,
  privateKeyPem,
  scope,
  fetch: fetchImpl = globalThis.fetch,
  now = Date.now,
}) {
  assert.match(String(appId ?? '').trim(), /^\d{1,20}$/u, 'Invalid App ID');
  assert.match(
    String(installationId ?? '').trim(),
    /^\d{1,20}$/u,
    'Invalid Installation ID'
  );
  const permissions =
    scope === 'tag'
      ? { contents: 'write' }
      : scope === 'dispatch'
        ? { actions: 'write' }
        : scope === 'actions-read'
          ? { actions: 'read' }
          : scope === 'read'
            ? { contents: 'read' }
            : null;
  assert.ok(permissions, `Unknown token scope: ${scope}`);

  const jwt = await signAppJwt(
    String(appId).trim(),
    privateKeyPem,
    Math.floor(now() / 1000)
  );
  let res;
  try {
    res = await fetchImpl(
      `${GITHUB_API}/app/installations/${String(installationId).trim()}/access_tokens`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json',
          'User-Agent': 'tuturuuu-release-tagger',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: JSON.stringify({
          repositories: [REPO_NAME],
          permissions,
        }),
        signal: AbortSignal.timeout(15_000),
      }
    );
  } catch {
    throw new TokenMintError('TOKEN_MINT_NETWORK_ERROR', {
      status: 0,
      rateLimited: false,
      authFailure: false,
    });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const rateLimited = isRateLimitedResponse(res.status, res.headers, data);
    const authFailure =
      res.status === 401 || isExplicitPermissionDenied(res.status, data);
    throw new TokenMintError(`TOKEN_MINT_HTTP_${res.status}`, {
      status: res.status,
      rateLimited,
      retryAfterMs: rateLimited ? parseRetryAfterMs(res.headers) : undefined,
      authFailure,
    });
  }
  if (data?.permissions) assertNarrowInstallationPermissions(data.permissions);
  assert.ok(
    typeof data?.token === 'string' && data.token.length > 0,
    'Empty minted token'
  );
  return data.token;
}

export async function fetchOidcToken(env, fetchImpl = globalThis.fetch) {
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const bearer = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  assert.ok(url && bearer, 'OIDC token unavailable');
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetchImpl(`${url}${sep}audience=${MAIN_FOLLOW_AUDIENCE}`, {
    headers: { Authorization: `Bearer ${bearer}` },
    signal: AbortSignal.timeout(15_000),
  });
  assert.ok(res.ok, `OIDC request failed: ${res.status}`);
  const data = await res.json();
  assert.ok(typeof data?.value === 'string', 'Missing OIDC JWT');
  return data.value;
}
