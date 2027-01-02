// Who calls a gateway. GitHub signs a token for one job of one run, which lasts for
// minutes. Each gateway names its audience, its environment and its workflows.
const ISSUER = 'https://token.actions.githubusercontent.com';
const REPOSITORY = 'tutur3u/platform';
const REF = 'refs/heads/main';
/** The number of this repository. A new one of the same name has another. */
export const REPOSITORY_ID = '536896722';
export const OWNER_ID = '107694301';
const SKEW = 30;
const LONGEST = 600;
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

/**
 * `workflows` says for each file what it may do, and optionally who may start it
 * and by which event. Only a start by hand counts unless it says otherwise.
 */
export const identityFor =
  ({ audience, environment, workflows }) =>
  async (authorization, { fetch: request = fetch, now = Date.now } = {}) => {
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
    const [, file] =
      /^tutur3u\/platform\/\.github\/workflows\/([a-z0-9-]+\.yaml)@refs\/heads\/main$/u.exec(
        claims.workflow_ref ?? ''
      ) ?? [];
    const allowed =
      file && Object.hasOwn(workflows, file) ? workflows[file] : null;
    if (
      !allowed ||
      claims.iss !== ISSUER ||
      claims.aud !== audience ||
      claims.repository !== REPOSITORY ||
      claims.ref !== REF ||
      claims.ref_type !== 'branch' ||
      claims.environment !== environment ||
      claims.sub !== `repo:${REPOSITORY}:environment:${environment}` ||
      // GitHub promises this one only for a shared workflow, which has no say here.
      ![undefined, claims.workflow_ref].includes(claims.job_workflow_ref) ||
      claims.runner_environment !== 'github-hosted' ||
      typeof claims.jti !== 'string' ||
      !claims.jti ||
      claims.jti.length > 256 ||
      claims.workflow_sha !== claims.sha ||
      !sha.test(claims.sha ?? '') ||
      claims.repository_id !== REPOSITORY_ID ||
      claims.repository_owner_id !== OWNER_ID ||
      !id.test(claims.run_id ?? '') ||
      String(claims.run_attempt) !== '1' ||
      !(allowed.events ?? ['workflow_dispatch']).includes(claims.event_name) ||
      (allowed.actors && !allowed.actors.includes(claims.actor_id)) ||
      !Number.isSafeInteger(claims.iat) ||
      !Number.isSafeInteger(claims.nbf) ||
      !Number.isSafeInteger(claims.exp) ||
      claims.iat > time + SKEW ||
      claims.nbf > time + SKEW ||
      claims.exp <= time ||
      // GitHub sets the end. The age keeps a token from being used much later.
      time - claims.iat > LONGEST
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
      action: allowed.action,
      event: claims.event_name,
      actor: claims.actor_id,
      run: String(claims.run_id),
      tools: claims.sha,
      // What GitHub says beyond its promises. The first real token shows it.
      claims: {
        workflow: claims.job_workflow_ref !== undefined,
        environment: claims.environment_node_id ?? null,
      },
    };
  };
