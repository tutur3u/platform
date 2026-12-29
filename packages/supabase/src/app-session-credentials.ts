/**
 * The one list of places an app-session (`ttr_app_`) access token can arrive.
 *
 * Two readers must agree on it:
 * - the app-session resolver in `@tuturuuu/auth` (which re-exports this
 *   module), which turns the first verified token into the request's actor;
 * - `createClient(request)` in `@tuturuuu/supabase/next/server`, which must
 *   hand any such request the isolated anonymous client instead of a Supabase
 *   session client.
 *
 * If one of them reads a source the other misses, the actor and the client's
 * session can name different users. The module lives in this package because
 * `@tuturuuu/auth` depends on `@tuturuuu/supabase`, so it has no imports.
 */

export const APP_SESSION_TOKEN_PREFIX = 'ttr_app_';
export const APP_SESSION_COOKIE_NAME = 'tuturuuu_app_session';
export const WEB_APP_SESSION_COOKIE_NAME = 'tuturuuu_web_app_session';
export const APP_LOGOUT_COOKIE_NAME = '__Host-tuturuuu_app_signed_out';

export type AppSessionTokenSource =
  | { readonly kind: 'bearer' }
  | { readonly kind: 'cookie'; readonly name: string };

/** Access-token sources in precedence order: bearer, then cookies. */
export const APP_SESSION_TOKEN_SOURCES: readonly AppSessionTokenSource[] =
  Object.freeze([
    Object.freeze({ kind: 'bearer' as const }),
    Object.freeze({
      kind: 'cookie' as const,
      name: WEB_APP_SESSION_COOKIE_NAME,
    }),
    Object.freeze({ kind: 'cookie' as const, name: APP_SESSION_COOKIE_NAME }),
  ]);

export type AppSessionCredentialRequest = Pick<Request, 'headers'> & {
  cookies?: {
    get?: (name: string) => { value?: string } | string | undefined;
  };
};

export function isAppSessionToken(value: string | null | undefined) {
  return Boolean(value?.startsWith(APP_SESSION_TOKEN_PREFIX));
}

/**
 * The one reading of a Bearer token: the scheme in any case, one or more
 * spaces, then a token of printable ASCII characters and nothing else. The
 * account check and every client that acts on the token use this function, so
 * they always see the same token.
 */
export function readBearerToken(headers: Pick<Headers, 'get'>) {
  const value = headers.get('authorization') ?? headers.get('Authorization');
  return /^bearer +([\x21-\x7e]+)$/i.exec(value ?? '')?.[1] ?? null;
}

const CREDENTIAL_COOKIE =
  /^(?:tuturuuu_(?:web_)?app_session|(?:__(?:Secure|Host)-)?sb-[a-z0-9-]+-auth-token(?:\.\d+)?)$/i;

function hasOneCookieReading(part: string, separator: number) {
  // Browsers write `name=value; name=value`. Readers that trim, that keep an
  // undecoded value and that decode it all agree on that form.
  const pair = part.replace(/^ +/, '');
  const value = part.slice(separator + 1);
  if (pair !== pair.trim() || /\s$/.test(part.slice(0, separator)))
    return false;
  try {
    return decodeURIComponent(value) === value || !/^[[{]/.test(value);
  } catch {
    return false;
  }
}

/**
 * Whether a request carries a Bearer value or a session cookie that two readers
 * could understand differently. Such a request is refused, never interpreted.
 */
export function hasUnclearCredential(headers: Pick<Headers, 'get'>) {
  const authorization =
    headers.get('authorization') ?? headers.get('Authorization') ?? '';
  if (/^\s*bearer\s/i.test(authorization) && !readBearerToken(headers))
    return true;
  return (headers.get('cookie') ?? '').split(';').some((part) => {
    const separator = part.indexOf('=');
    return (
      separator > 0 &&
      CREDENTIAL_COOKIE.test(part.slice(0, separator).trim()) &&
      !hasOneCookieReading(part, separator)
    );
  });
}

const PROVIDER_COOKIE = /-auth-token(?:\.\d+)?$/i;

/**
 * The session cookies a browser has to drop before it can sign in again: each
 * one that `hasUnclearCredential` refuses, and with a part of the provider
 * session every other part of it.
 */
export function getUnclearCredentialCookieNames(
  headers: Pick<Headers, 'get'>
): string[] {
  const cookies = (headers.get('cookie') ?? '').split(';').flatMap((part) => {
    const separator = part.indexOf('=');
    const name = part.slice(0, Math.max(separator, 0)).trim();
    return CREDENTIAL_COOKIE.test(name)
      ? [{ name, clear: hasOneCookieReading(part, separator) }]
      : [];
  });
  const unclear = cookies.filter(({ clear }) => !clear);
  const provider = unclear.some(({ name }) => PROVIDER_COOKIE.test(name));
  return [
    ...new Set(
      cookies
        .filter(
          (cookie) =>
            !cookie.clear || (provider && PROVIDER_COOKIE.test(cookie.name))
        )
        .map(({ name }) => name)
    ),
  ];
}

/**
 * The cookies in a header, read as the framework's own cookie store reads
 * them: names as written, decoded values, and the last one of a repeated name.
 */
export function readCookieHeader(header: string | null) {
  const cookies = new Map<string, string>();
  for (const pair of (header ?? '').split(/; */)) {
    const separator = pair.indexOf('=');
    if (separator <= 0) continue;
    try {
      cookies.set(
        pair.slice(0, separator),
        decodeURIComponent(pair.slice(separator + 1))
      );
    } catch {
      // The cookie store drops a value that it cannot decode.
    }
  }
  return cookies;
}

function readCookieStoreValue(
  request: AppSessionCredentialRequest,
  name: string
) {
  const cookieValue = request.cookies?.get?.(name);

  if (typeof cookieValue === 'string') {
    return cookieValue;
  }

  return cookieValue?.value || null;
}

function readCookieValue(request: AppSessionCredentialRequest, name: string) {
  return (
    readCookieStoreValue(request, name) ??
    readCookieHeader(request.headers.get('cookie')).get(name) ??
    null
  );
}

function namesCookie(request: AppSessionCredentialRequest, name: string) {
  return (request.headers.get('cookie') ?? '')
    .split(';')
    .some((part) => part.split('=', 1)[0]?.trim() === name);
}

function readSourceValue(
  request: AppSessionCredentialRequest,
  source: AppSessionTokenSource
) {
  return source.kind === 'bearer'
    ? readBearerToken(request.headers)
    : readCookieValue(request, source.name);
}

/** The request's app-session tokens, deduplicated, in source order. */
export function getAppSessionTokenCandidates(
  request: AppSessionCredentialRequest
) {
  const tokens = new Set<string>();

  for (const source of APP_SESSION_TOKEN_SOURCES) {
    const value = readSourceValue(request, source);

    if (value && isAppSessionToken(value)) {
      tokens.add(value);
    }
  }

  return [...tokens];
}

/**
 * True when any source carries an app-session credential. It reads each source
 * at least as loosely as `getAppSessionTokenCandidates`: any Bearer spelling
 * counts, and a listed cookie counts by name whatever its value, so a
 * malformed token still isolates the request client instead of falling back
 * to the Supabase session.
 */
export function requestCarriesAppSessionCredential(
  request: AppSessionCredentialRequest
) {
  return APP_SESSION_TOKEN_SOURCES.some((source) => {
    if (source.kind === 'bearer') {
      const authorization =
        request.headers.get('authorization') ??
        request.headers.get('Authorization');

      return isAppSessionToken(
        /^\s*bearer\s+(\S+)/iu.exec(authorization ?? '')?.[1]
      );
    }

    return (
      readCookieStoreValue(request, source.name) !== null ||
      namesCookie(request, source.name)
    );
  });
}
