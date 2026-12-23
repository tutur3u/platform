// Read-only production readback for the finance instruments release.
//
//   node scripts/ci/finance-instruments-readback.mjs lookup
//   node scripts/ci/finance-instruments-readback.mjs flag finance|web
//
// Every request is a fixed GET. Output is limited to the words below, HTTP
// statuses and error codes of a fixed shape: never a body, a binding value or
// a provider message. Anything except the exact expected answer fails.
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { currentDeployment } from './cf-worker-current-deployment.mjs';
import {
  CLOUDFLARE_ACCOUNT_ID,
  SUPABASE_PROJECT_REF,
} from './shared-secret-targets.mjs';

export const FLAG = 'ENABLE_FINANCE_INSTRUMENTS';
export const WORKERS = Object.freeze({
  finance: 'tuturuuu-finance',
  web: 'tuturuuu-web-vinext-api-core',
});
const LOOKUP = 'lookup_finance_instrument_transaction_link';
const TIMEOUT_MS = 20_000;
const MAX_LOOKUP_BODY = 4096;
const VERSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const LEGACY_KEY = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/u;
const SECRET_KEY = /^sb_secret_[\w-]+$/u;
const PUBLISHABLE_KEY = /^sb_publishable_[\w-]+$/u;

/** An error whose message is safe to print. */
class ReadbackError extends Error {}

/** SQLSTATE and PostgREST codes only; any other value stays unprinted. */
function errorCode(body) {
  try {
    const code = JSON.parse(body)?.code;
    return /^(?:[0-9A-Z]{5}|PGRST[0-9A-Z]{3})$/u.test(code) ? code : 'none';
  } catch {
    return 'none';
  }
}

/** Judges one lookup answer. `answer` is null when no answer arrived. */
export function judgeLookup(caller, answer) {
  if (!answer) return { ok: false, text: 'unknown (no answer)' };
  const { status, body } = answer;
  const code = errorCode(body);
  const text = `status=${status} code=${code}`;
  if (caller === 'service') {
    const ok = status === 200 && body === 'null';
    return {
      ok,
      text: ok
        ? 'status=200 body=null'
        : `${text}${status === 200 ? ' body=unexpected' : ''}`,
    };
  }
  // The API resolved the function and Postgres refused the anon role.
  if (caller === 'signed-out')
    return { ok: status === 401 && code === '42501', text };
  // Without a key the API gateway refuses before Postgres.
  if (caller === 'keyless') return { ok: status === 401, text };
  return { ok: false, text: 'unknown caller' };
}

async function ask(fetchImpl, url, headers) {
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'Accept-Profile': 'private', ...headers },
    });
    const body = await response.text();
    return body.length > MAX_LOOKUP_BODY
      ? null
      : { status: response.status, body };
  } catch {
    return null;
  }
}

/** Asks as the service role, as a signed-out visitor and with no key. */
export async function readLookup({ env, fetchImpl = fetch }) {
  const secret = env.PRODUCTION_SUPABASE_SECRET_KEY ?? '';
  const publishable = env.PRODUCTION_SUPABASE_PUBLISHABLE_KEY ?? '';
  const legacy = LEGACY_KEY.test(secret);
  if (!legacy && !SECRET_KEY.test(secret))
    throw new ReadbackError('Missing or invalid service key');
  if (!PUBLISHABLE_KEY.test(publishable))
    throw new ReadbackError('Missing or invalid publishable key');
  const callers = {
    service: {
      apikey: secret,
      ...(legacy && { Authorization: `Bearer ${secret}` }),
    },
    'signed-out': { apikey: publishable },
    keyless: {},
  };
  // Random IDs match no row, so a permitted call returns null.
  const query = new URLSearchParams({
    p_ws_id: randomUUID(),
    p_transaction_id: randomUUID(),
  });
  const url = `https://${SUPABASE_PROJECT_REF}.supabase.co/rest/v1/rpc/${LOOKUP}?${query}`;
  return Promise.all(
    Object.entries(callers).map(async ([caller, headers]) => ({
      name: `lookup as ${caller}`,
      ...judgeLookup(caller, await ask(fetchImpl, url, headers)),
    }))
  );
}

/** The flag state one Worker version's bindings prove. */
export function flagState(bindings) {
  if (
    !Array.isArray(bindings) ||
    bindings.length === 0 ||
    !bindings.every(
      (binding) =>
        typeof binding?.name === 'string' && typeof binding.type === 'string'
    )
  )
    return 'unknown';
  const matches = bindings.filter(({ name }) => name === FLAG);
  if (matches.length === 0) return 'absent';
  if (matches.length > 1) return 'unknown';
  const [{ type, text }] = matches;
  if (type === 'secret_text') return 'secret-value-unknown';
  if (type !== 'plain_text' || typeof text !== 'string') return 'unknown';
  return text === 'true' ? 'TRUE' : 'not-true';
}

/** Only a flag that is proven off passes. */
export function judgeFlag(states) {
  return (
    states.length > 0 &&
    states.every((state) => state === 'absent' || state === 'not-true')
  );
}

/** Reads the flag on every version that takes traffic on one Worker. */
export async function readFlag({ env, worker, fetchImpl = fetch }) {
  if (!Object.hasOwn(WORKERS, worker))
    throw new ReadbackError('Unknown Worker');
  if (env.CLOUDFLARE_API_TOKEN || env.WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN)
    throw new ReadbackError('Deploy credential forbidden in this readback');
  const token = env.WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN;
  if (!token) throw new ReadbackError('Missing read credential');
  const script = `/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${WORKERS[worker]}`;
  const name = `${FLAG} on ${WORKERS[worker]}`;
  let status = 'none';
  const request = async (path) => {
    status = 'none';
    const response = await fetchImpl(
      `https://api.cloudflare.com/client/v4${path}`,
      {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    status = response.status;
    const body = await response.json();
    if (response.status !== 200 || body?.success !== true) throw new Error();
    return body;
  };
  try {
    const serving = async () =>
      (await currentDeployment(request, `${script}/deployments`))
        .deployments[0];
    const before = await serving();
    const states = [];
    for (const { version_id: id } of before.versions) {
      if (!VERSION_ID.test(id)) throw new Error();
      const { result } = await request(`${script}/versions/${id}`);
      states.push(
        result?.id === id ? flagState(result.resources?.bindings) : 'unknown'
      );
    }
    // A deployment during the reads would leave the new version unchecked.
    if ((await serving()).id !== before.id)
      return { name, ok: false, text: 'unknown (deployment changed)' };
    return { name, ok: judgeFlag(states), text: states.join(', ') };
  } catch {
    return { name, ok: false, text: `unknown (last status=${status})` };
  }
}

/** Runs one mode, prints its results and returns the exit code. */
export async function run({ args, env, fetchImpl, log = console.log }) {
  try {
    if (env.RUNNER_DEBUG === '1' || env.ACTIONS_STEP_DEBUG === 'true')
      throw new ReadbackError('Debug logging must be off for this readback');
    const [mode, worker, ...rest] = args;
    let results;
    if (mode === 'lookup' && worker === undefined)
      results = await readLookup({ env, fetchImpl });
    else if (mode === 'flag' && rest.length === 0)
      results = [await readFlag({ env, worker, fetchImpl })];
    else throw new ReadbackError('Unknown readback mode');
    for (const { name, ok, text } of results)
      log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${text}`);
    return results.every(({ ok }) => ok) ? 0 : 1;
  } catch (error) {
    // Only deliberately written messages may reach the log.
    log(
      `FAIL ${error instanceof ReadbackError ? error.message : 'Readback failed'}`
    );
    return 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await run({
    args: process.argv.slice(2),
    env: process.env,
  });
}
