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

function readBearerValue(request: AppSessionCredentialRequest) {
  const authorization =
    request.headers.get('authorization') ??
    request.headers.get('Authorization');

  if (!authorization?.toLowerCase().startsWith('bearer ')) {
    return null;
  }

  return authorization.slice(7).trim();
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

function readCookieHeaderEntry(
  request: AppSessionCredentialRequest,
  name: string
) {
  const cookieHeader = request.headers.get('cookie');

  if (!cookieHeader) {
    return { present: false, value: null };
  }

  for (const part of cookieHeader.split(';')) {
    const [rawName, ...rawValueParts] = part.trim().split('=');

    if (rawName === name) {
      try {
        return {
          present: true,
          value: decodeURIComponent(rawValueParts.join('=')),
        };
      } catch {
        return { present: true, value: null };
      }
    }
  }

  return { present: false, value: null };
}

function readCookieValue(request: AppSessionCredentialRequest, name: string) {
  return (
    readCookieStoreValue(request, name) ??
    readCookieHeaderEntry(request, name).value
  );
}

function readSourceValue(
  request: AppSessionCredentialRequest,
  source: AppSessionTokenSource
) {
  return source.kind === 'bearer'
    ? readBearerValue(request)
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
      readCookieHeaderEntry(request, source.name).present
    );
  });
}
