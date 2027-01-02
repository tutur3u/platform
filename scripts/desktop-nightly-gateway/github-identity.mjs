const ISSUER = 'https://token.actions.githubusercontent.com';
const AUDIENCE = 'tuturuuu-desktop-nightly-publish';
const REPOSITORY = 'tutur3u/platform';
const REF = 'refs/heads/main';
const ENVIRONMENT = 'desktop-nightly-publish';
const WORKFLOW =
  REPOSITORY + '/.github/workflows/desktop-nightly-publish.yaml@' + REF;
const sha = /^[a-f0-9]{40}$/u;
const id = /^[1-9]\d*$/u;

function claimsOf(value) {
  return JSON.parse(new TextDecoder().decode(bytesOf(value)));
}

function bytesOf(value) {
  if (!/^[A-Za-z0-9_-]+$/u.test(value))
    throw new Error('Invalid token encoding');
  return Uint8Array.from(
    atob(value.replace(/-/gu, '+').replace(/_/gu, '/')),
    (byte) => byte.charCodeAt(0)
  );
}

const keyCache = new WeakMap();
async function issuerKeys(request, time) {
  const cached = keyCache.get(request);
  if (cached?.expires > time) return cached.value;
  const value = (async () => {
    const response = await request(ISSUER + '/.well-known/jwks', {
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    if (response.redirected || response.status !== 200)
      throw new Error('Issuer keys unavailable');
    const { keys } = await response.json();
    if (!Array.isArray(keys) || keys.length === 0 || keys.length > 32)
      throw new Error('Unusable issuer keys');
    return keys;
  })();
  keyCache.set(request, { value, expires: time + 60_000 });
  try {
    return await value;
  } catch (error) {
    if (keyCache.get(request)?.value === value) keyCache.delete(request);
    throw error;
  }
}

export async function githubIdentity(
  authorization,
  { fetch: request = fetch, now = Date.now } = {}
) {
  const token = /^Bearer ([A-Za-z0-9_.-]{1,12000})$/u.exec(
    authorization ?? ''
  )?.[1];
  if (!token) throw new Error('Missing identity');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid identity');
  const [header, payload, signature] = parts;
  const { alg, kid } = claimsOf(header);
  if (alg !== 'RS256' || !/^[A-Za-z0-9_=-]{1,256}$/u.test(kid ?? ''))
    throw new Error('Invalid identity header');
  const claims = claimsOf(payload);
  const time = Math.floor(now() / 1000);
  if (
    claims.iss !== ISSUER ||
    claims.aud !== AUDIENCE ||
    claims.repository !== REPOSITORY ||
    claims.ref !== REF ||
    claims.ref_type !== 'branch' ||
    claims.environment !== ENVIRONMENT ||
    claims.sub !== `repo:${REPOSITORY}:environment:${ENVIRONMENT}` ||
    claims.workflow_ref !== WORKFLOW ||
    claims.job_workflow_ref !== WORKFLOW ||
    claims.runner_environment !== 'github-hosted' ||
    typeof claims.jti !== 'string' ||
    !claims.jti ||
    claims.jti.length > 256 ||
    claims.workflow_sha !== claims.sha ||
    !sha.test(claims.sha ?? '') ||
    !id.test(claims.repository_id ?? '') ||
    !id.test(claims.run_id ?? '') ||
    String(claims.run_attempt) !== '1' ||
    !['schedule', 'workflow_dispatch'].includes(claims.event_name) ||
    !Number.isSafeInteger(claims.iat) ||
    !Number.isSafeInteger(claims.nbf) ||
    !Number.isSafeInteger(claims.exp) ||
    claims.iat > time ||
    claims.nbf > time ||
    claims.exp <= time ||
    claims.exp <= claims.iat ||
    claims.exp - claims.iat > 600
  )
    throw new Error('Untrusted publication identity');
  const keys = await issuerKeys(request, now());
  const matches = keys.filter(
    (key) =>
      key.kid === kid &&
      key.kty === 'RSA' &&
      key.use === 'sig' &&
      key.alg === 'RS256'
  );
  if (matches.length !== 1) throw new Error('Issuer signing key unavailable');
  const key = await crypto.subtle.importKey(
    'jwk',
    matches[0],
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    bytesOf(signature),
    new TextEncoder().encode(header + '.' + payload)
  );
  if (!valid) throw new Error('Invalid identity signature');
  return {
    tokenId: claims.jti,
    repositoryId: String(claims.repository_id),
    workflowCommit: claims.workflow_sha,
    run: String(claims.run_id),
    expires: claims.exp * 1000,
  };
}
