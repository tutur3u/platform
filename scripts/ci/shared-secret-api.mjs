// Provider calls for the dispatch-only secret workflows. A secret value only
// ever travels in a request body; it is never placed in a URL or header, and
// no message built here quotes a response body, so a provider echoing the
// value back cannot reach the log. Fetch is injected for tests.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  CLOUDFLARE_ACCOUNT_ID,
  SUPABASE_PROJECT_REF,
} from './shared-secret-targets.mjs';

const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';
const SUPABASE_API = 'https://api.supabase.com';
const TIMEOUT_MS = 30_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Supabase Management API rejects hyphenated key names with HTTP 400; use
// lowercase alphanumeric words separated by underscores.
export const SUPABASE_KEY_NAME = /^[a-z][a-z0-9_]{2,40}$/;
// Output of `openssl rand -base64 48` and Supabase API keys.
export const SECRET_VALUE = /^[A-Za-z0-9+/=._-]{32,512}$/;

export function assertSupabaseKeyName(name) {
  assert.ok(
    typeof name === 'string' && SUPABASE_KEY_NAME.test(name),
    'Supabase key name must be lowercase alphanumeric with underscores only'
  );
  return name;
}

export function assertSecretValue(value) {
  assert.ok(
    typeof value === 'string' && SECRET_VALUE.test(value),
    'secret value is missing or has an unexpected shape'
  );
  return value;
}

/** The workflow declares the hard-coded identity; a differing value is a bug. */
export function assertDeclaredIdentity(env) {
  assert.ok(
    env.CLOUDFLARE_ACCOUNT_ID === undefined ||
      env.CLOUDFLARE_ACCOUNT_ID === CLOUDFLARE_ACCOUNT_ID,
    'CLOUDFLARE_ACCOUNT_ID differs from the reviewed account'
  );
  assert.ok(
    env.SUPABASE_PROJECT_REF === undefined ||
      env.SUPABASE_PROJECT_REF === SUPABASE_PROJECT_REF,
    'SUPABASE_PROJECT_REF differs from the reviewed project'
  );
}

/** Numeric provider error codes only; free-form text is never printed. */
function codes(body) {
  const list = (Array.isArray(body?.errors) ? body.errors : [])
    .map((entry) => entry?.code)
    .filter((code) => Number.isSafeInteger(code))
    .slice(0, 3);
  return list.length ? ` (codes ${list.join(', ')})` : '';
}

export async function send(
  fetchImpl,
  label,
  url,
  { token, method = 'GET', body }
) {
  const response = await fetchImpl(url, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined && { accept: 'application/json' }),
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  let parsed;
  try {
    parsed = await response.json();
  } catch {
    // A parse error can quote the body; drop it.
  }
  assert.ok(
    response.ok,
    `${label} failed with HTTP ${response.status}${codes(parsed)}`
  );
  assert.ok(parsed && typeof parsed === 'object', `${label} returned no JSON`);
  return parsed;
}

export const worker = (name) =>
  `${CLOUDFLARE_API}/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${encodeURIComponent(name)}`;

// Cloudflare ---------------------------------------------------------------

export async function workerExists({ token, name, fetchImpl = fetch }) {
  const response = await fetchImpl(`${worker(name)}/settings`, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
  });
  if (response.status === 404) return false;
  assert.ok(
    response.ok,
    `Worker lookup failed with HTTP ${response.status} for ${name}`
  );
  return true;
}

export async function putWorkerSecret({ value, ...request }) {
  assertSecretValue(value);
  await putSecretText({ ...request, text: value });
}

/** The literals a signer switch may hold. They are not secret values. */
export const SWITCH_VALUES = Object.freeze(['current', 'next']);

/**
 * Stored as a secret so that a later deploy of the Worker keeps it; a
 * plain-text var absent from the deploy config would be dropped.
 */
export async function putWorkerSwitch({ selection, ...request }) {
  assert.ok(SWITCH_VALUES.includes(selection), 'unknown signer selection');
  await putSecretText({ ...request, text: selection });
}

async function putSecretText({
  token,
  name,
  binding,
  text,
  fetchImpl = fetch,
}) {
  const body = await send(
    fetchImpl,
    `secret write ${binding} on ${name}`,
    `${worker(name)}/secrets`,
    {
      token,
      method: 'PUT',
      body: { name: binding, text, type: 'secret_text' },
    }
  );
  assert.ok(body.success === true, `secret write rejected for ${name}`);
}

export async function listWorkerSecrets({ token, name, fetchImpl = fetch }) {
  const body = await send(
    fetchImpl,
    `secret list on ${name}`,
    `${worker(name)}/secrets`,
    { token }
  );
  assert.ok(Array.isArray(body.result), `secret list unavailable for ${name}`);
  return body.result.map((entry) => ({ name: entry?.name, type: entry?.type }));
}

/** Gateway Workers whose service bindings can serve another Worker. */
export const SERVING_GATEWAYS = Object.freeze([
  'tuturuuu-gateway',
  'tuturuuu-apex-redirect',
]);

export const VERSION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Bindings of every version the active deployment serves. Settings describe
 * the newest upload, which a staged 0% version or a split rollout hides, so
 * this reads the deployment and each serving version instead. One array per
 * serving version; a read failure or a malformed deployment throws.
 */
export async function servingVersionBindings({ token, name, fetchImpl }) {
  const { result } = await send(
    fetchImpl,
    `deployments of ${name}`,
    `${worker(name)}/deployments`,
    { token }
  );
  const versions = result?.deployments?.[0]?.versions;
  const serving = Array.isArray(versions)
    ? versions.filter((version) => version?.percentage !== 0)
    : [];
  assert.ok(
    serving.length > 0 &&
      serving.every(
        ({ percentage, version_id }) =>
          percentage > 0 && VERSION_ID.test(version_id ?? '')
      ),
    `active deployment of ${name} is missing or malformed`
  );
  const bindings = [];
  for (const { version_id } of serving) {
    const { result: version } = await send(
      fetchImpl,
      `serving version of ${name}`,
      `${worker(name)}/versions/${version_id}`,
      { token }
    );
    assert.ok(
      version?.id === version_id && Array.isArray(version.resources?.bindings),
      `serving version of ${name} lists no bindings`
    );
    bindings.push(version.resources.bindings);
  }
  return bindings;
}

/** The bindings of every serving version, as one list. */
export async function servingBindings(request) {
  return (await servingVersionBindings(request)).flat();
}

/**
 * How a Worker kept unrouted could still be reached or hold the chain: an
 * enabled workers.dev or preview URL, a Custom Domain, a service binding on a
 * serving gateway version, or a secret on its newest or any serving version.
 * An absent Worker is not exposed. Zone routes need a zone-scoped token and
 * are audited by the Cloudflare operator.
 */
export async function unroutedExposure({ token, name, fetchImpl = fetch }) {
  if (!(await workerExists({ token, name, fetchImpl }))) return [];
  const account = `${CLOUDFLARE_API}/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers`;
  const exposure = [];
  const { result: subdomain } = await send(
    fetchImpl,
    `workers.dev state of ${name}`,
    `${worker(name)}/subdomain`,
    { token }
  );
  if (subdomain?.enabled !== false) exposure.push('workers.dev URL');
  if (subdomain?.previews_enabled !== false) exposure.push('preview URLs');
  const { result: domains } = await send(
    fetchImpl,
    `Custom Domains of ${name}`,
    `${account}/domains?service=${encodeURIComponent(name)}`,
    { token }
  );
  if (!Array.isArray(domains) || domains.length) exposure.push('Custom Domain');
  for (const gateway of SERVING_GATEWAYS) {
    if (!(await workerExists({ token, name: gateway, fetchImpl }))) continue;
    const bindings = await servingBindings({ token, name: gateway, fetchImpl });
    if (bindings.some((binding) => binding?.service === name))
      exposure.push(`${gateway} binding`);
  }
  const serving = await servingBindings({ token, name, fetchImpl });
  if (
    (await listWorkerSecrets({ token, name, fetchImpl })).length ||
    serving.some((binding) => binding?.type === 'secret_text')
  )
    exposure.push('bound secrets');
  return exposure;
}

export const COMMIT = /^[0-9a-f]{40}$/u;
// Edges converge on a new deployment within minutes; a younger one may still
// be answering from the version it replaced.
export const SETTLED_MS = 10 * 60 * 1000;

/** The one deployment serving all traffic of `name` with one version. */
async function soleServingVersion({ token, name, fetchImpl, now }) {
  const { result } = await send(
    fetchImpl,
    `deployments of ${name}`,
    `${worker(name)}/deployments`,
    { token }
  );
  const deployment = result?.deployments?.[0];
  const versions = deployment?.versions;
  const serving = Array.isArray(versions)
    ? versions.filter((version) => version?.percentage !== 0)
    : [];
  assert.ok(
    serving.length === 1 &&
      serving[0].percentage === 100 &&
      VERSION_ID.test(serving[0].version_id ?? '') &&
      VERSION_ID.test(deployment.id ?? ''),
    `${name} does not serve one version at 100%`
  );
  const created = Date.parse(deployment.created_on ?? '');
  assert.ok(
    Number.isFinite(created) && now() - created >= SETTLED_MS,
    `${name} deployment is not yet ${SETTLED_MS / 60_000} minutes old`
  );
  return `${deployment.id}/${serving[0].version_id}`;
}

const VERSION_HEADER = 'x-tuturuuu-worker-version';
const ACCOUNT = /^[0-9a-f]{32}$/u;

/** One build-info answer: its commit and the version header it came with. */
async function readBuildInfo({ name, buildInfo, appName, fetchImpl }) {
  const url = new URL(buildInfo);
  // A fresh query keeps any cache from answering for an older version.
  url.searchParams.set('nonce', randomUUID());
  let response;
  let info;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'application/json', 'cache-control': 'no-cache' },
    });
    info = await response.json();
  } catch {
    // The reason can quote the body; only the outcome is reported.
  }
  assert.ok(
    response?.ok && info && typeof info === 'object',
    `build-info of ${name} is unreadable`
  );
  assert.ok(
    info.appName === appName,
    `build-info of ${name} is not ${appName}`
  );
  assert.ok(
    typeof info.commitHash === 'string' && COMMIT.test(info.commitHash),
    `build-info of ${name} names no commit`
  );
  return {
    commit: info.commitHash,
    served: response.headers?.get?.(VERSION_HEADER) ?? null,
  };
}

/**
 * The commit a Web-delegated Worker serves. Its public build-info is read
 * twice without credentials, between two reads of the active deployment that
 * must name the same settled deployment and single version at 100%, so the
 * answer is that version's.
 */
export async function webDelegatedCommit({
  token,
  name,
  buildInfo,
  appName,
  fetchImpl = fetch,
  now = Date.now,
}) {
  const request = { token, name, fetchImpl, now };
  const serving = await soleServingVersion(request);
  const read = { name, buildInfo, appName, fetchImpl };
  const { commit } = await readBuildInfo(read);
  assert.ok(
    (await readBuildInfo(read)).commit === commit,
    `build-info of ${name} answered with two commits`
  );
  assert.ok(
    (await soleServingVersion(request)) === serving,
    `${name} changed its serving deployment while build-info was read`
  );
  return commit;
}

/**
 * The commit a Web-delegated Worker on another account serves, from its
 * public build-info alone; the switch token cannot read that account. Both
 * reads must come from `name` (a version header `<name>@<version id>`) and
 * name the same version and the same commit.
 */
export async function buildInfoCommit({
  name,
  buildInfo,
  appName,
  fetchImpl = fetch,
}) {
  const read = { name, buildInfo, appName, fetchImpl };
  const builds = [await readBuildInfo(read), await readBuildInfo(read)];
  for (const { served } of builds)
    assert.ok(
      typeof served === 'string' &&
        served.startsWith(`${name}@`) &&
        UUID.test(served.slice(name.length + 1)),
      `build-info of ${name} did not come from a version of ${name}`
    );
  assert.ok(
    builds[0].served === builds[1].served &&
      builds[0].commit === builds[1].commit,
    `build-info of ${name} answered from two builds`
  );
  return builds[0].commit;
}

/**
 * A Web-delegated Worker on the switch token's account is read through its
 * deployments; one the inventory places on another account only through
 * build-info. Any other pairing of account and proof is refused.
 */
export function delegatedCommit({ account, proof, ...request }) {
  if (
    proof === undefined &&
    (account === undefined || account === CLOUDFLARE_ACCOUNT_ID)
  )
    return webDelegatedCommit(request);
  assert.ok(
    proof === 'build-info' &&
      ACCOUNT.test(account ?? '') &&
      account !== CLOUDFLARE_ACCOUNT_ID,
    `${request.name}: proof ${proof ?? 'deployments'} on account ${account ?? CLOUDFLARE_ACCOUNT_ID} is not a reviewed pairing`
  );
  return buildInfoCommit(request);
}

// Supabase -----------------------------------------------------------------

const keysPath = (ref) =>
  `${SUPABASE_API}/v1/projects/${encodeURIComponent(ref)}/api-keys`;

/** Key listing without values: `reveal=false`. */
export async function listSupabaseKeys({ token, ref, fetchImpl = fetch }) {
  const body = await send(
    fetchImpl,
    'Supabase key list',
    `${keysPath(ref)}?reveal=false`,
    { token }
  );
  assert.ok(Array.isArray(body), 'Supabase key list unavailable');
  return body.map((entry) => ({
    name: entry?.name,
    id: entry?.id,
    type: entry?.type,
  }));
}

/** Creates a secret key and returns its value; the caller must mask it. */
export async function createSupabaseKey({
  token,
  ref,
  name,
  fetchImpl = fetch,
}) {
  assertSupabaseKeyName(name);
  const body = await send(
    fetchImpl,
    'Supabase key creation',
    `${keysPath(ref)}?reveal=true`,
    { token, method: 'POST', body: { type: 'secret', name } }
  );
  return assertSecretValue(body.api_key);
}

export async function deleteSupabaseKey({ token, ref, id, fetchImpl = fetch }) {
  assert.ok(UUID.test(id), 'Supabase key has an unexpected id shape');
  await send(
    fetchImpl,
    'Supabase key deletion',
    `${keysPath(ref)}/${id}?reveal=false`,
    { token, method: 'DELETE' }
  );
}

// Readback verification (names and types only) ------------------------------

function unique(entries, predicate, label) {
  const matches = entries.filter(predicate);
  assert.equal(matches.length, 1, `${label}: expected exactly one entry`);
  return matches[0];
}

/** One `secret_text` entry for the binding, no duplicates. */
export function verifyWorkerSecret(entries, name, binding) {
  const entry = unique(
    entries,
    (item) => item.name === binding,
    `${name} secret ${binding}`
  );
  assert.equal(entry.type, 'secret_text', `${name} ${binding}: wrong type`);
  return `${name}: ${binding} (${entry.type})`;
}

export function verifySupabaseKey(entries, name) {
  const entry = unique(
    entries,
    (item) => item.name === name,
    `Supabase key ${name}`
  );
  assert.equal(entry.type, 'secret', `Supabase key ${name}: wrong type`);
  assert.ok(UUID.test(entry.id), `Supabase key ${name}: unexpected id shape`);
  return `supabase key ${name} id ${entry.id} (${entry.type})`;
}

/** Re-read until the verifier passes; provider lists can lag a write. */
export async function readBack(read, verify, { attempts = 5, delayMs = 3000 }) {
  let failure;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return verify(await read());
    } catch (error) {
      if (!(error instanceof assert.AssertionError)) throw error;
      failure = error;
      if (attempt < attempts)
        await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw failure;
}
