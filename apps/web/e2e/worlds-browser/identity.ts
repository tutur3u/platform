import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  APP_REDEEM_PROOF_HEADER,
  verifyAppRedeemProof,
} from '@tuturuuu/auth/app-redeem-proof';
import {
  createAppSessionToken,
  hasAppLogoutFence,
  verifyAppSessionToken,
} from '@tuturuuu/auth/app-session-core';
import { SHARED_APP_ORIGIN } from '@tuturuuu/utils/app-mounts';
import {
  parseCrossAppPkceChallenge,
  PKCE_CODE_VERIFIER_PATTERN,
} from '../../src/lib/auth/cross-app-pkce.ts';
import { resolveWorldsApexTarget } from '../../src/lib/auth/worlds-return.ts';

const webCookie = 'sb-worlds-fixture-auth-token';
const returnPath = '/api/v1/auth/cross-app-return';
const verifyPath = '/api/v1/auth/cross-app-token/verify';
const lifetime = 7200;

const form = `<!doctype html><html lang="en">
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Fixture sign-in</title>
<main><h1>Fixture sign-in</h1>
<form method="post" autocomplete="off">
<label>Password <input type="password" name="password" required></label>
<label>Authenticator code <input name="otp" inputmode="numeric" required></label>
<button id="password" name="action" value="password">Sign in</button>
</form>
<form method="post">
<button id="oauth" name="action" value="oauth">Approve OAuth</button>
<button id="cancel" name="action" value="cancel">Cancel</button>
<button id="restart" name="action" value="restart">Add account</button>
</form></main></html>`;

function only(params: URLSearchParams, key: string) {
  const values = params.getAll(key);
  return values.length === 1 ? values[0] : undefined;
}

function handoff(params: URLSearchParams) {
  const callback = URL.parse(only(params, 'returnUrl') ?? '');
  const target = resolveWorldsApexTarget(callback);
  const pkce = parseCrossAppPkceChallenge({
    codeChallenge: only(params, 'code_challenge'),
    codeChallengeMethod: only(params, 'code_challenge_method'),
  });
  if (
    !pkce ||
    !target ||
    !callback ||
    callback.pathname !== target.verifyTokenPath ||
    !only(callback.searchParams, 'nextUrl') ||
    [...callback.searchParams.keys()].some((key) => key !== 'nextUrl')
  )
    return null;
  const next = new URL(target.canonicalReturnUrl);
  if (!/^[\w-]{22}$/.test(only(next.searchParams, 'state') ?? '')) return null;
  return { callback, challenge: pkce.codeChallenge };
}

function cookie(request: Request, name: string) {
  const values = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name + '='));
  return values.length === 1 ? values[0]?.slice(name.length + 1) : undefined;
}

function response(status: number, body: string | null = null) {
  const headers = new Headers({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  });
  if (body) headers.set('Content-Type', 'text/html; charset=utf-8');
  return new Response(body, { status, headers });
}

function redirect(callback: URL) {
  const result = response(303);
  result.headers.set('Location', callback.href);
  return result;
}

type Account = { userId: string; email: string };
type Browser = {
  active: Account | null;
  saved: Set<Account>;
  expires: number;
};

export function createIdentity(secret: string) {
  if (!secret.trim() || secret.trim() !== secret)
    throw new Error('Expected an explicit fixture secret');
  const a = { userId: randomUUID(), email: 'alice@example.test' };
  const b = { userId: randomUUID(), email: 'bob@example.test' };
  const password = randomBytes(24).toString('base64url');
  const key = randomBytes(20);
  const browsers = new Map<string, Browser>();
  const codes = new Map<
    string,
    {
      browserId: string;
      challenge: string;
      expires: number;
    }
  >();

  function otp(step = Math.floor(Date.now() / 30_000)) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const digest = createHmac('sha1', key).update(counter).digest();
    const offset = digest.readUInt8(digest.length - 1) & 15;
    return String(
      (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000
    ).padStart(6, '0');
  }

  function browser(id: string) {
    const state = browsers.get(id);
    if (state && state.expires > Date.now()) return state;
    browsers.delete(id);
    return null;
  }

  // Rotate the opaque handle on each account change, invalidating outstanding codes.
  function activate(result: Response, id: string, active: Account | null) {
    const saved = browser(id)?.saved ?? new Set<Account>();
    browsers.delete(id);
    if (active) saved.add(active);
    const next = saved.size ? randomBytes(32).toString('hex') : '';
    if (next)
      browsers.set(next, {
        active,
        saved,
        expires: Date.now() + lifetime * 1000,
      });
    result.headers.set(
      'Set-Cookie',
      `${webCookie}=${next}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${next ? lifetime : 0}`
    );
    return next;
  }

  async function redeem(request: Request) {
    const data: unknown = await request.json().catch(() => null);
    if (
      !data ||
      typeof data !== 'object' ||
      !('targetApp' in data) ||
      data.targetApp !== 'worlds' ||
      !('token' in data) ||
      typeof data.token !== 'string' ||
      !('codeVerifier' in data) ||
      typeof data.codeVerifier !== 'string' ||
      !PKCE_CODE_VERIFIER_PATTERN.test(data.codeVerifier)
    )
      return response(400);
    const { token, codeVerifier, targetApp } = data;
    const code = codes.get(token);
    if (
      !code ||
      code.expires <= Date.now() ||
      !verifyAppRedeemProof(
        {
          targetApp,
          credential: token,
          proof: request.headers.get(APP_REDEEM_PROOF_HEADER),
        },
        secret
      ) ||
      createHash('sha256').update(codeVerifier).digest('base64url') !==
        code.challenge
    )
      return response(401);
    codes.delete(token);
    const account = browser(code.browserId)?.active;
    if (!account) return response(401);
    const session = createAppSessionToken(
      { ...account, targetApp, expiresInSeconds: lifetime },
      { secret, now: new Date(Date.now()) }
    );
    return Response.json(
      { valid: true, userId: account.userId, appSessionToken: session.token },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  async function fetch(request: Request): Promise<Response> {
    const { origin, pathname, searchParams } = new URL(request.url);
    if (origin !== SHARED_APP_ORIGIN) return response(403);
    const { method } = request;
    if (pathname === verifyPath)
      return method === 'POST' ? redeem(request) : response(405);
    if (method === 'POST' && request.headers.get('origin') !== origin)
      return response(403);

    const id = cookie(request, webCookie) ?? '';
    const state = browser(id);
    if (pathname.startsWith('/fixture/')) {
      if (method !== 'POST') return response(405);
      const result = response(204);
      if (pathname === '/fixture/switch') {
        if (!state?.active) return response(401);
        activate(result, id, b);
      } else if (
        pathname === '/fixture/logout' ||
        pathname === '/fixture/all'
      ) {
        if (pathname === '/fixture/all') state?.saved.clear();
        else if (state?.active) state.saved.delete(state.active);
        activate(result, id, null);
      } else return response(404);
      return result;
    }

    if (pathname !== returnPath) return response(404);
    if (hasAppLogoutFence(request) || request.headers.has('authorization'))
      return response(401);
    if (method === 'HEAD') {
      const token = cookie(request, '__Secure-worlds_session');
      if (!state?.active || !token) return response(401);
      const session = verifyAppSessionToken(token, {
        targetApp: 'worlds',
        now: new Date(Date.now()),
        secret,
      });
      return response(
        session.ok && session.claims.sub === state.active.userId ? 204 : 401
      );
    }
    if (method !== 'GET' && method !== 'POST') return response(405);
    const target = handoff(searchParams);
    if (!target) return response(400);
    const { callback, challenge } = target;
    let browserId = id;
    const result = response(303);
    if (method === 'GET') {
      if (!state?.active) return response(200, form);
    } else {
      const fields = new URLSearchParams(await request.text());
      const action = only(fields, 'action');
      if (action === 'restart') return redirect(callback);
      if (action === 'cancel') return response(401);
      if (action === 'password') {
        const step = Math.floor(Date.now() / 30_000);
        const value = only(fields, 'otp');
        if (
          only(fields, 'password') !== password ||
          (value !== otp(step) && value !== otp(step - 1))
        )
          return response(401);
      } else if (action !== 'oauth') return response(400);
      browserId = activate(result, id, a);
    }
    const token = randomBytes(32).toString('hex');
    codes.set(token, { browserId, challenge, expires: Date.now() + 60_000 });
    callback.searchParams.set('token', token);
    callback.searchParams.set('targetApp', 'worlds');
    result.headers.set('Location', callback.href);
    return result;
  }

  return {
    actors: { a: a.userId, b: b.userId },
    fetch,
    password,
    otp: () => otp(),
  };
}
