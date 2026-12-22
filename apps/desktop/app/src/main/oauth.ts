import {
  LOGIN_URL,
  NATIVE_CALLBACK_URL,
  OAUTH_CALLBACK_URL,
  OAUTH_START_URL,
  PROTOCOL_SCHEME,
} from './config.ts';
import { isCleanUrlText } from './url-text.ts';

export type OAuthHandoff = {
  /** Opened in the system browser. */
  browserUrl: string;
  /** Web callback, without a code, that finishes this sign-in in the window. */
  completionUrl: string;
};

export type OAuthStart =
  | { kind: 'none' }
  | { kind: 'handoff'; handoff: OAuthHandoff }
  | { kind: 'rejected'; reason: string };

export type LoginCallback =
  | { kind: 'code'; code: string }
  | { kind: 'error' }
  | { kind: 'rejected'; reason: string };

/** Destination parameters the web callback revalidates on its own. */
const COMPLETION_PARAMS = [
  'returnUrl',
  'nextUrl',
  'multiAccount',
  'code_challenge',
  'code_challenge_method',
  'shareProfile',
  'liveClass',
] as const;

const CALLBACK_PARAMS = new Set([
  'code',
  'error',
  'error_code',
  'error_description',
  'sb',
]);
const CODE_PATTERN = /^[A-Za-z0-9._~-]{1,255}$/;
const CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;
const PROVIDER_PATTERN = /^[a-z0-9_:-]{1,64}$/;
const PENDING_LOGIN_TTL_MS = 10 * 60 * 1000;

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function single(params: URLSearchParams, name: string): string | null {
  const values = params.getAll(name);
  return values.length === 1 ? (values[0] ?? null) : null;
}

function completionUrlFrom(redirectTo: string | null): string {
  const completion = new URL(OAUTH_CALLBACK_URL);
  const requested = redirectTo ? parseUrl(redirectTo) : null;
  if (
    requested &&
    `${requested.origin}${requested.pathname}` === OAUTH_CALLBACK_URL &&
    !requested.username &&
    !requested.password
  )
    for (const name of COMPLETION_PARAMS) {
      const value = single(requested.searchParams, name);
      if (value) completion.searchParams.set(name, value);
    }
  return completion.href;
}

/**
 * Turns a web OAuth start into a system-browser sign-in that returns through
 * the app's protocol. Only `redirect_to` changes: the PKCE verifier stays in
 * the window's cookies, so a code intercepted on the way back is useless.
 */
export function prepareOAuthHandoff(raw: string): OAuthStart {
  const url = parseUrl(raw);
  if (!url || `${url.origin}${url.pathname}` !== OAUTH_START_URL)
    return { kind: 'none' };
  if (url.username || url.password)
    return { kind: 'rejected', reason: 'credentials-in-url' };

  const provider = single(url.searchParams, 'provider');
  if (!provider || !PROVIDER_PATTERN.test(provider))
    return { kind: 'rejected', reason: 'invalid-oauth-provider' };

  // Without PKCE the provider flow would return raw tokens to the protocol.
  const challenge = single(url.searchParams, 'code_challenge');
  const method = single(url.searchParams, 'code_challenge_method');
  if (
    !challenge ||
    !CHALLENGE_PATTERN.test(challenge) ||
    method?.toLowerCase() !== 's256'
  )
    return { kind: 'rejected', reason: 'oauth-without-pkce' };

  const completionUrl = completionUrlFrom(
    single(url.searchParams, 'redirect_to')
  );
  url.searchParams.set('redirect_to', NATIVE_CALLBACK_URL);
  url.hash = '';
  return {
    kind: 'handoff',
    handoff: { browserUrl: url.href, completionUrl },
  };
}

/** Accepts only the exact callback address with Supabase's own parameters. */
export function parseLoginCallback(raw: string): LoginCallback {
  const rejected = (reason: string): LoginCallback => ({
    kind: 'rejected',
    reason,
  });
  if (!isCleanUrlText(raw)) return rejected('malformed-url');
  const url = parseUrl(raw);
  if (
    !url ||
    url.protocol !== `${PROTOCOL_SCHEME}:` ||
    url.host !== 'login-callback' ||
    url.username ||
    url.password ||
    (url.pathname !== '' && url.pathname !== '/')
  )
    return rejected('not-a-login-callback');

  const names = [...url.searchParams.keys()];
  if (new Set(names).size !== names.length)
    return rejected('duplicate-parameter');
  if (names.some((name) => !CALLBACK_PARAMS.has(name)))
    return rejected('unexpected-parameter');
  // Supabase may append an empty `sb` marker; it never carries a value.
  if (url.searchParams.get('sb')) return rejected('unexpected-parameter');
  if (/(?:^#|&)(?:access|refresh|provider)_(?:refresh_)?token=/i.test(url.hash))
    return rejected('token-in-callback');

  const code = url.searchParams.get('code');
  const hasError = names.some((name) => name.startsWith('error'));
  if (code !== null && hasError) return rejected('ambiguous-callback');
  if (hasError) return { kind: 'error' };
  if (code === null || !CODE_PATTERN.test(code))
    return rejected('invalid-code');
  return { kind: 'code', code };
}

/**
 * One sign-in at a time, started from this window. Callbacks nobody asked for
 * are dropped, so another app or page cannot steer the window through them.
 */
export class PendingLogin {
  #pending: { completionUrl: string; expiresAt: number } | null = null;

  start(completionUrl: string, now = Date.now()): void {
    this.#pending = { completionUrl, expiresAt: now + PENDING_LOGIN_TTL_MS };
  }

  /** The URL that finishes the sign-in, or null when the callback is ignored. */
  resolve(raw: string, now = Date.now()): string | null {
    const callback = parseLoginCallback(raw);
    if (callback.kind === 'rejected') return null;
    const pending = this.#pending;
    if (!pending) return null;
    this.#pending = null;
    if (now >= pending.expiresAt) return null;
    if (callback.kind === 'error') return LOGIN_URL;
    const url = new URL(pending.completionUrl);
    url.searchParams.set('code', callback.code);
    return url.href;
  }
}
