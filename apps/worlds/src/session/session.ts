import { createHash, randomBytes } from 'node:crypto';
import {
  type CoordinationSecrets,
  resolveCoordinationSecrets,
  verifyWithAcceptedSecrets,
} from '@tuturuuu/auth/app-coordination-secrets';
import {
  APP_REDEEM_PROOF_HEADER,
  createAppRedeemProof,
} from '@tuturuuu/auth/app-redeem-proof';
import {
  hasAppLogoutFence,
  verifyAppSessionToken,
} from '@tuturuuu/auth/app-session-core';
import {
  WORLDS_APEX_ORIGIN,
  WORLDS_BASE_PATH,
  WORLDS_CALLBACK_PATH,
  WORLDS_LOGIN_PATH,
  WORLDS_LOGOUT_PATH,
  WORLDS_SESSION_STATUS_PATH,
  worldsLabsRedirect,
} from '../mount.ts';
import { isActorId, isRecord } from '../multiplayer/admission.ts';

const TARGET = 'worlds';
// No verifier, token or identity. The callback may start one fresh exchange
// for this exact destination if Web cleared login state during account choice.
const RESTART_COOKIE = '__Secure-worlds_restart';
function restartKey(next: URL) {
  return createHash('sha256')
    .update(next.pathname + next.search)
    .digest('base64url');
}
const STATE_COOKIE = '__Secure-worlds_login_state';
export const WORLDS_SESSION_COOKIE = '__Secure-worlds_session';
/**
 * Worlds has no renewal of its own, so a sign-in counts for at most an hour
 * from when Web issued it. Signing in again asks Web for the current account.
 */
export const WORLDS_SESSION_MAX_SECONDS = 60 * 60;

export type WorldsSessionEnv = {
  /** Accept-only slot that stages a new coordination secret. */
  APP_COORDINATION_TOKEN_NEXT_SECRET?: string;
  /** `next` signs with the slot; `current` (default) keeps it accept-only. */
  APP_COORDINATION_TOKEN_SIGNER?: string;
  WORLDS_CONSOLIDATION_ENABLED?: string;
  WORLDS_VIEWER_ORIGIN?: string;
  TUTURUUU_APP_COORDINATION_SECRET?: string;
};

export function readCookie(request: Request, name: string) {
  const matches = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name + '='));
  return matches.length === 1 ? matches[0]?.slice(name.length + 1) : undefined;
}

function verifyWorldsActor(
  token: string,
  secrets: CoordinationSecrets,
  now: number
) {
  const result = verifyWithAcceptedSecrets(secrets, (secret) =>
    verifyAppSessionToken(token, {
      targetApp: TARGET,
      secret,
      now: new Date(now),
    })
  );
  if (!result.ok) return null;
  const { sub, exp, iat } = result.claims;
  const sessionExpiresAt = Math.min(exp, iat + WORLDS_SESSION_MAX_SECONDS);
  if (!isActorId(sub) || iat * 1000 > now || sessionExpiresAt * 1000 <= now)
    return null;
  return { id: sub, sessionExpiresAt };
}

export function resolveWorldsActor(
  request: Request,
  env: WorldsSessionEnv,
  now = Date.now()
) {
  const { origin, pathname } = new URL(request.url);
  const secrets = resolveCoordinationSecrets(env);
  if (
    !secrets ||
    origin !== env.WORLDS_VIEWER_ORIGIN ||
    (pathname !== WORLDS_BASE_PATH &&
      !pathname.startsWith(`${WORLDS_BASE_PATH}/`)) ||
    hasAppLogoutFence(request)
  )
    return null;
  const token = readCookie(request, WORLDS_SESSION_COOKIE);
  if (!token) return null;
  try {
    return verifyWorldsActor(token, secrets, now);
  } catch {
    return null;
  }
}

/** Tells the page only whether its own Worlds sign-in still counts. */
export function handleWorldsSessionStatus(
  request: Request,
  env: WorldsSessionEnv,
  now = Date.now()
) {
  const url = new URL(request.url);
  const answer = (status: number) =>
    new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  if (
    url.origin !== env.WORLDS_VIEWER_ORIGIN ||
    url.pathname !== WORLDS_SESSION_STATUS_PATH
  )
    return answer(404);
  if (request.method !== 'GET') return answer(405);
  if (!resolveCoordinationSecrets(env)) return answer(503);
  return answer(resolveWorldsActor(request, env, now) ? 204 : 401);
}

export function isWorldsConsolidationEnabled(env: WorldsSessionEnv) {
  return env.WORLDS_CONSOLIDATION_ENABLED === 'true';
}

function parseNextUrl(value: string | null, origin: string) {
  if (!value) return null;
  try {
    const decoded = decodeURIComponent(value);
    const unsafe = (input: string) =>
      /%(?:25|2f|5c)|[\\#\p{Cc}]|\.\.|\/\//iu.test(input);
    if (unsafe(value) || unsafe(decoded)) return null;
    const [pathname] = value.split('?', 1);
    if (
      !pathname ||
      !/^\/worlds(?:\/(?:explore|(?:mind|labs|hive|studio)(?:\/.*)?))?$/.test(
        pathname
      )
    )
      return null;
    const next = new URL(value, origin);
    // URL parsing can normalize encoded dot segments.
    if (next.pathname !== pathname) return null;
    next.pathname = worldsLabsRedirect(pathname) ?? pathname;
    return next;
  } catch {
    return null;
  }
}

function privateHeaders() {
  return new Headers({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  });
}

function setCookie(
  headers: Headers,
  name: string,
  value: string,
  maxAge: number
) {
  headers.append(
    'Set-Cookie',
    `${name}=${value}; Path=${WORLDS_BASE_PATH}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`
  );
}

export async function handleWorldsSession(
  request: Request,
  env: WorldsSessionEnv,
  checkAccount?: (request: Request, token: string) => Promise<boolean | null>
) {
  const url = new URL(request.url);
  const headers = privateHeaders();
  const reject = (status: number) => new Response(null, { status, headers });
  const redirect = (location: string) => {
    headers.set('Location', location);
    return reject(303);
  };
  const origin = request.headers.get('Origin');
  if (
    url.origin !== env.WORLDS_VIEWER_ORIGIN ||
    (origin !== null && origin !== url.origin)
  )
    return reject(403);
  if (request.headers.has('purpose') || request.headers.has('sec-purpose'))
    return reject(403);

  const { pathname } = url;
  const legacyPath =
    url.origin !== WORLDS_APEX_ORIGIN &&
    (pathname === '/login' || pathname === '/verify-token');
  if (pathname === WORLDS_LOGOUT_PATH) {
    if (request.method !== 'POST') return reject(405);
    if (origin !== url.origin) return reject(403);
    setCookie(headers, '__Secure-worlds_join', '', 0);
    setCookie(headers, WORLDS_SESSION_COOKIE, '', 0);
    setCookie(headers, STATE_COOKIE, '', 0);
    setCookie(headers, RESTART_COOKIE, '', 0);
    return redirect(WORLDS_BASE_PATH);
  }
  if (
    !legacyPath &&
    pathname !== WORLDS_LOGIN_PATH &&
    pathname !== WORLDS_CALLBACK_PATH
  )
    return reject(404);
  if (request.method !== 'GET') return reject(405);
  if (legacyPath)
    return redirect(`${WORLDS_BASE_PATH}${pathname}${url.search}`);

  const secrets = resolveCoordinationSecrets(env);
  if (!secrets) return reject(503);

  function begin(next: URL, join: string | null, retry: boolean) {
    const nonce = randomBytes(16).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    next.searchParams.set('state', nonce);
    if (url.searchParams.get('lang') === 'vi')
      next.searchParams.set('lang', 'vi');
    // The Web issuer unwraps the root callback used by the legacy viewer.
    const callback = new URL(
      url.origin === WORLDS_APEX_ORIGIN
        ? WORLDS_CALLBACK_PATH
        : '/verify-token',
      url.origin
    );
    callback.searchParams.set('nextUrl', next.pathname + next.search);
    const login = new URL('/api/v1/auth/cross-app-return', WORLDS_APEX_ORIGIN);
    login.searchParams.set('returnUrl', callback.href);
    login.searchParams.set(
      'code_challenge',
      createHash('sha256').update(verifier).digest('base64url')
    );
    login.searchParams.set('code_challenge_method', 'S256');

    const suffix =
      next.pathname === '/worlds/explore' && join && /^[a-f0-9]{32}$/.test(join)
        ? '.' + join
        : '';
    setCookie(headers, STATE_COOKIE, `${nonce}.${verifier}${suffix}`, 600);
    if (url.origin === WORLDS_APEX_ORIGIN) {
      setCookie(
        headers,
        RESTART_COOKIE,
        retry ? '' : restartKey(next) + suffix,
        retry ? 0 : 600
      );
    }
    return redirect(login.href);
  }
  if (pathname === WORLDS_LOGIN_PATH) {
    const nextPath = url.searchParams.get('nextUrl');
    const next =
      nextPath !== null
        ? parseNextUrl(nextPath, url.origin)
        : new URL(WORLDS_BASE_PATH, url.origin);
    if (!next) return reject(400);
    return begin(next, url.searchParams.get('join'), false);
  }

  const token = url.searchParams.get('token');
  const next = parseNextUrl(url.searchParams.get('nextUrl'), url.origin);
  const state = readCookie(request, STATE_COOKIE);
  const restart = readCookie(request, RESTART_COOKIE);
  const [nonce, verifier, join, extra] = (state ?? '').split('.');
  if (
    !token ||
    !/^[a-f0-9]{64}$/.test(token) ||
    url.searchParams.get('targetApp') !== TARGET ||
    hasAppLogoutFence(request) ||
    !next ||
    next.searchParams.getAll('state').length !== 1
  )
    return reject(401);
  if (
    url.origin === WORLDS_APEX_ORIGIN &&
    restart &&
    !request.headers
      .get('cookie')
      ?.split(';')
      .some((part) => part.trim().startsWith(STATE_COOKIE + '='))
  ) {
    const [key, pendingJoin, extraPart] = restart.split('.');
    if (
      key !== restartKey(next) ||
      extraPart !== undefined ||
      (pendingJoin !== undefined && !/^[a-f0-9]{32}$/.test(pendingJoin))
    )
      return reject(401);
    // Discard the original handoff without redeeming it. No token or
    // verifier is copied into the fresh authorization request.
    return begin(next, pendingJoin ?? null, true);
  }
  if (
    !nonce ||
    !/^[A-Za-z0-9_-]{22}$/.test(nonce) ||
    !verifier ||
    !/^[A-Za-z0-9_-]{43}$/.test(verifier) ||
    (join !== undefined && !/^[a-f0-9]{32}$/.test(join)) ||
    extra !== undefined ||
    next.searchParams.get('state') !== nonce
  )
    return reject(401);

  setCookie(headers, STATE_COOKIE, '', 0);
  if (restart) setCookie(headers, RESTART_COOKIE, '', 0);
  try {
    const response = await fetch(
      new Request(
        new URL('/api/v1/auth/cross-app-token/verify', WORLDS_APEX_ORIGIN),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            [APP_REDEEM_PROOF_HEADER]: createAppRedeemProof(
              TARGET,
              token,
              secrets.signing
            ),
          },
          body: JSON.stringify({
            targetApp: TARGET,
            token,
            codeVerifier: verifier,
          }),
          redirect: 'manual',
          signal: AbortSignal.timeout(8000),
        }
      )
    );
    if (!response.ok) return reject(response.status >= 500 ? 503 : 401);
    const body: unknown = await response.json();
    if (
      !isRecord(body) ||
      body.valid !== true ||
      typeof body.appSessionToken !== 'string'
    )
      return reject(401);
    const now = Date.now();
    const actor = verifyWorldsActor(body.appSessionToken, secrets, now);
    if (!actor || actor.id !== body.userId) return reject(401);
    if (url.origin === WORLDS_APEX_ORIGIN && checkAccount) {
      const match = await checkAccount(request, body.appSessionToken);
      if (match !== true) return reject(match === false ? 401 : 503);
    }
    // This public generation marker grants no access. A switch or logout removes
    // it so an open hall in another tab can close its old socket as well.
    const generation = join ?? randomBytes(16).toString('hex');
    const lifetime = actor.sessionExpiresAt - Math.floor(Date.now() / 1000);
    if (lifetime <= 0) return reject(401);
    headers.append(
      'Set-Cookie',
      `__Secure-worlds_join=${generation}; Path=/worlds; Max-Age=${lifetime}; Secure; SameSite=Lax`
    );
    if (join && next.pathname === '/worlds/explore') next.hash = 'join=' + join;
    setCookie(headers, WORLDS_SESSION_COOKIE, body.appSessionToken, lifetime);
    next.searchParams.delete('state');
    return redirect(next.pathname + next.search + next.hash);
  } catch {
    return reject(503);
  }
}
