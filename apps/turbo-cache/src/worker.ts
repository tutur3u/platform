import {
  checkUpload,
  readSnapshot,
  snapshotKey,
  writeSnapshot,
} from './artifacts';
import { bearerDigest, timingSafeEqualHex } from './auth';
import type { OperationClass } from './budget';
import { type CacheConfig, type Env, readConfig } from './config';
import {
  createKeySource,
  type Family,
  HOST,
  identify,
  isFamily,
  type KeySource,
} from './identity';
import {
  ASSERTION,
  createMachineKeys,
  identifyMachine,
  type MachineKeys,
  readMachines,
} from './machines';

export { TurboCacheBudget } from './budget-object';

const SNAPSHOT_PATH = /^\/v1\/snapshots\/([a-z0-9-]{1,40})$/;
// Budget denials are memoized per isolate; every allowance is durably reserved
// in the Durable Object.
const DENIAL_MEMO_MS = 60_000;

export interface HandlerState {
  deniedUntil: Partial<Record<OperationClass, number>>;
  now: () => Date;
  keys: KeySource;
  machineKeys: MachineKeys;
}

type Admission =
  | { allowed: true; runId: number; warning: boolean }
  | { allowed: false; reason: string };

function json(body: unknown, status = 200, extra?: Record<string, string>) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...extra },
  });
}

function error(status: number, code: string, extra?: Record<string, string>) {
  return json({ error: { code, message: code } }, status, extra);
}

function budgetStub(env: Env) {
  return env.BUDGET.get(env.BUDGET.idFromName('global'));
}

async function admit(
  env: Env,
  state: HandlerState,
  family: Family,
  runId: number,
  operation: OperationClass,
  bytes: number
): Promise<Admission> {
  const now = state.now().getTime();
  if ((state.deniedUntil[operation] ?? 0) > now)
    return { allowed: false, reason: 'paused' };
  let reason = 'budget_unavailable';
  try {
    const response = await budgetStub(env).fetch('https://budget/admit', {
      method: 'POST',
      body: JSON.stringify({
        operation,
        count: 1,
        bytes,
        family,
        runId,
      }),
    });
    const result = (await response.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (
      response.ok &&
      result?.allowed === true &&
      Number.isSafeInteger(result.runId)
    )
      return {
        allowed: true,
        runId: result.runId as number,
        warning: result.warning === true,
      };
    if (typeof result?.reason === 'string') reason = result.reason;
  } catch {
    // An unanswered reservation is never retried and never grants access.
  }
  // These two describe the entry, not the budget: the next caller may differ.
  if (reason !== 'not-newer' && reason !== 'empty')
    state.deniedUntil[operation] = now + DENIAL_MEMO_MS;
  return { allowed: false, reason };
}

async function handleAdmin(request: Request, env: Env, config: CacheConfig) {
  const digest = await bearerDigest(request.headers.get('authorization'));
  if (
    !config.adminSha256 ||
    !digest ||
    !timingSafeEqualHex(digest, config.adminSha256)
  )
    return error(401, 'unauthorized');
  const { pathname } = new URL(request.url);
  if (request.method === 'GET' && pathname === '/admin/budget')
    return budgetStub(env).fetch('https://budget/state');
  if (request.method === 'POST' && pathname === '/admin/budget/init')
    return budgetStub(env).fetch('https://budget/init', { method: 'POST' });
  if (request.method === 'POST' && pathname === '/admin/fence') {
    return budgetStub(env).fetch('https://budget/fence', {
      method: 'POST',
      body: await request.text(),
    });
  }
  return error(404, 'not_found');
}

async function download(
  env: Env,
  config: CacheConfig,
  state: HandlerState,
  family: Family,
  runId: number
) {
  const admission = await admit(env, state, family, runId, 'class-b', 0);
  // A refused read is reported as a miss: the job then runs the tasks, which
  // can only cost time, never return a stale result.
  if (!admission.allowed)
    return error(404, 'not_found', {
      'x-turbo-cache-denied': admission.reason,
    });
  const found = await readSnapshot(
    env.ARTIFACTS,
    snapshotKey(family, admission.runId),
    admission.runId,
    config,
    state.now()
  );
  return found ?? error(404, 'not_found');
}

// A machine names no run: it gets the newest one and can never write.
async function downloadForMachine(
  request: Request,
  env: Env,
  config: CacheConfig,
  state: HandlerState,
  family: Family
) {
  const machine = await identifyMachine(
    request.headers.get(ASSERTION),
    readMachines(env.TURBO_CACHE_MACHINES),
    state.machineKeys,
    state.now()
  );
  if (machine === null) return error(401, 'unauthorized');
  if (env.REQUEST_LIMITER) {
    const { success } = await env.REQUEST_LIMITER.limit({
      key: `machine-${machine}`,
    });
    if (!success) return error(429, 'rate_limited', { 'Retry-After': '10' });
  }
  const response = await download(env, config, state, family, 1);
  if (request.method === 'GET') return response;
  await response.body?.cancel();
  return new Response(null, response);
}

async function upload(
  request: Request,
  env: Env,
  config: CacheConfig,
  state: HandlerState,
  family: Family,
  runId: number
) {
  if (config.mode !== 'read-write') return error(403, 'read_only');
  const checked = checkUpload(request, config);
  if (!checked.ok) return error(checked.status, checked.error);
  const admission = await admit(
    env,
    state,
    family,
    runId,
    'class-a',
    checked.length
  );
  if (!admission.allowed)
    return error(
      admission.reason === 'not-newer' ? 409 : 503,
      admission.reason === 'not-newer' ? 'not_newer' : 'cache_paused',
      { 'x-turbo-cache-denied': admission.reason }
    );
  const stored = await writeSnapshot(
    env.ARTIFACTS,
    snapshotKey(family, runId),
    request,
    checked.tag
  );
  if (!stored) return error(409, 'already_exists');
  const published = await budgetStub(env).fetch('https://budget/publish', {
    method: 'POST',
    body: JSON.stringify({ family, runId }),
  });
  if (!published.ok) return error(503, 'not_published');
  if (admission.warning)
    console.warn('Turbo cache spending estimate reached its warning level');
  return json(
    { stored: true },
    201,
    admission.warning ? { 'x-turbo-cache-spend': 'warning' } : undefined
  );
}

export function createHandler(
  state: HandlerState = {
    deniedUntil: {},
    now: () => new Date(),
    keys: createKeySource(),
    machineKeys: createMachineKeys(),
  }
) {
  return async function handle(request: Request, env: Env): Promise<Response> {
    const config = readConfig(env);
    const { hostname, pathname } = new URL(request.url);

    // Operator routes never answer on the public address.
    if (hostname !== HOST)
      return pathname.startsWith('/admin/')
        ? handleAdmin(request, env, config)
        : error(404, 'not_found');

    const family = SNAPSHOT_PATH.exec(pathname)?.[1];
    if (!isFamily(family)) return error(404, 'not_found');
    // Default-safe stop: an unset or unknown mode serves nothing and touches
    // no billable storage.
    if (config.mode === 'off') return error(503, 'cache_disabled');
    // Main's job always sends its GitHub identity. Without one, only a listed
    // machine may read.
    if (
      ['GET', 'HEAD'].includes(request.method) &&
      !request.headers.has('authorization') &&
      request.headers.has(ASSERTION)
    )
      return downloadForMachine(request, env, config, state, family);
    if (request.method !== 'GET' && request.method !== 'PUT')
      return error(405, 'method_not_allowed');

    const runId = await identify(
      request.headers.get('authorization'),
      family,
      state.keys,
      state.now()
    );
    if (runId === null) return error(401, 'unauthorized');

    if (env.REQUEST_LIMITER) {
      const { success } = await env.REQUEST_LIMITER.limit({
        key: String(runId),
      });
      if (!success) return error(429, 'rate_limited', { 'Retry-After': '10' });
    }

    return request.method === 'PUT'
      ? upload(request, env, config, state, family, runId)
      : download(env, config, state, family, runId);
  };
}

const handle = createHandler();

export default {
  fetch(request: Request, env: Env) {
    return handle(request, env);
  },
};
