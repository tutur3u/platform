import {
  checkUpload,
  HASH,
  MAX_BATCH_HASHES,
  queryArtifacts,
  readArtifact,
  writeArtifact,
} from './artifacts';
import { bearerDigest, findToken, timingSafeEqualHex } from './auth';
import { isBudgetState, type OperationClass, admit as reserve } from './budget';
import {
  type CacheConfig,
  type Env,
  readConfig,
  type TokenEntry,
} from './config';

export { TurboCacheBudget } from './budget-object';

const ARTIFACT_PATH = /^\/v8\/artifacts\/([^/]+)$/;
// Denials are memoized per isolate; every allowance is durably reserved in the DO.
const DENIAL_MEMO_MS = 60_000;

export interface HandlerState {
  deniedUntil: Partial<Record<OperationClass, number>>;
  now: () => Date;
}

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
  operation: OperationClass,
  count: number,
  bytes: number,
  slot?: string
) {
  const now = state.now().getTime();
  if ((state.deniedUntil[operation] ?? 0) > now)
    return { allowed: false, reason: 'paused' };
  try {
    const response = await budgetStub(env).fetch('https://budget/admit', {
      method: 'POST',
      body: JSON.stringify({ operation, count, bytes, slot }),
    });
    const result: unknown = await response.json().catch(() => null);
    if (
      response.ok &&
      result &&
      typeof result === 'object' &&
      'allowed' in result &&
      result.allowed === true
    )
      return { allowed: true, reason: undefined };
    state.deniedUntil[operation] = now + DENIAL_MEMO_MS;
    return {
      allowed: false,
      reason:
        result &&
        typeof result === 'object' &&
        'reason' in result &&
        typeof result.reason === 'string'
          ? result.reason
          : 'budget_unavailable',
    };
  } catch {
    state.deniedUntil[operation] = now + DENIAL_MEMO_MS;
    return { allowed: false, reason: 'budget_unavailable' };
  }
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

async function handleArtifacts(
  request: Request,
  env: Env,
  config: CacheConfig,
  token: TokenEntry,
  state: HandlerState,
  slot?: string
) {
  const { pathname } = new URL(request.url);
  const method = request.method;

  if (pathname === '/v8/artifacts/status' && method === 'GET') {
    const snapshot: unknown = await budgetStub(env)
      .fetch(`https://budget/state?status&reads=${token.read.length}`)
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    const now = state.now();
    const paused =
      !isBudgetState(snapshot, now) ||
      !reserve(
        snapshot,
        {
          operation: 'class-b',
          count: token.read.length,
          bytes: 0,
        },
        config.budget,
        now
      ).allowed;
    return json({ status: paused ? 'paused' : 'enabled' });
  }

  if (pathname === '/v8/artifacts/events' && method === 'POST') {
    // Usage analytics are accepted and discarded; they cost no storage ops.
    return json({});
  }

  if (pathname === '/v8/artifacts' && method === 'POST') {
    const body = (await request.json().catch(() => null)) as {
      hashes?: unknown;
    } | null;
    const hashes = body?.hashes;
    if (
      !Array.isArray(hashes) ||
      hashes.length < 1 ||
      hashes.length > MAX_BATCH_HASHES ||
      !hashes.every((hash) => typeof hash === 'string' && HASH.test(hash))
    )
      return error(400, 'invalid_hashes');
    const admission = await admit(
      env,
      state,
      'class-b',
      hashes.length * token.read.length,
      0
    );
    if (!admission.allowed) return error(503, 'cache_paused');
    return json(
      await queryArtifacts(env.ARTIFACTS, token, hashes, config, state.now())
    );
  }

  const match = ARTIFACT_PATH.exec(pathname);
  if (!match) return error(404, 'not_found');
  const hash = match[1];
  if (!HASH.test(hash)) return error(400, 'invalid_hash');

  if (method === 'GET' || method === 'HEAD') {
    const admission = await admit(
      env,
      state,
      'class-b',
      token.read.length,
      0,
      slot
    );
    // A denied read is reported as a miss: Turbo then runs the task, which
    // can only cost time, never return a stale result.
    if (!admission.allowed)
      return error(404, 'not_found', {
        'x-turbo-cache-denied': admission.reason ?? 'paused',
      });
    const found = await readArtifact(
      env.ARTIFACTS,
      token,
      hash,
      config,
      state.now(),
      method
    );
    return found ?? error(404, 'not_found');
  }

  if (method === 'PUT') {
    if (config.mode !== 'read-write' || !token.write)
      return error(403, 'read_only');
    const upload = checkUpload(request, config);
    if (!upload.ok) return error(upload.status, upload.error);
    const admission = await admit(
      env,
      state,
      'class-a',
      1,
      upload.length,
      slot
    );
    if (!admission.allowed)
      return error(503, 'cache_paused', {
        'x-turbo-cache-denied': admission.reason ?? 'paused',
      });
    const stored = await writeArtifact(
      env.ARTIFACTS,
      { ...token, write: token.write },
      hash,
      request,
      upload
    );
    if (!stored) return error(500, 'write_failed');
    return json({ urls: [`${token.write}/${hash}`] }, 202);
  }

  return error(405, 'method_not_allowed');
}

export function createHandler(
  state: HandlerState = { deniedUntil: {}, now: () => new Date() }
) {
  return async function handle(request: Request, env: Env): Promise<Response> {
    const config = readConfig(env);
    const { pathname } = new URL(request.url);

    const pilot =
      config.tokens.some((t) => t.id.startsWith('pilot-')) ||
      new URL(request.url).hostname === 'cache.tuturuuu.com';
    if (pilot && pathname.startsWith('/admin/')) return error(404, 'not_found');
    if (pathname.startsWith('/admin/'))
      return handleAdmin(request, env, config);
    if (!pathname.startsWith('/v8/artifacts')) return error(404, 'not_found');
    // Default-safe stop: an unset or unknown mode serves nothing and touches
    // no billable storage.
    if (config.mode === 'off') {
      if (pathname === '/v8/artifacts/status')
        return json({ status: 'disabled' });
      return error(503, 'cache_disabled');
    }

    const token = findToken(
      await bearerDigest(request.headers.get('authorization')),
      config.tokens
    );
    if (!token) return error(401, 'unauthorized');

    let slot: string | undefined;
    if (pilot) {
      const start = /^pilot-([0-9]{10})$/.exec(token.id);
      const elapsed = state.now().getTime() - Number(start?.[1]) * 1000;
      const number = request.headers.get('x-snapshot-slot') ?? '';
      if (
        !start ||
        !(elapsed >= 0 && elapsed < 86400000) ||
        config.tokens.length !== 1 ||
        token.read.length !== 1 ||
        token.read[0] !== 'pilot' ||
        token.write !== 'pilot' ||
        !/^(?:[0-9]|[1-4][0-9])$/.test(number) ||
        !['GET', 'PUT'].includes(request.method) ||
        request.url !==
          'https://cache.tuturuuu.com/v8/artifacts/7b15ce9feebc1a92062a1f8c7c2bc23ff1af9f5abd1f5c3c28a188376c39751d'
      )
        return error(403, 'outside_window');
      slot = number;
    }

    if (env.REQUEST_LIMITER) {
      const { success } = await env.REQUEST_LIMITER.limit({ key: token.id });
      if (!success) return error(429, 'rate_limited', { 'Retry-After': '10' });
    }

    return handleArtifacts(request, env, config, token, state, slot);
  };
}

const handle = createHandler();

export default {
  fetch(request: Request, env: Env) {
    return handle(request, env);
  },
};
