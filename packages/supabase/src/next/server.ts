import { createBrowserClient, createServerClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@tuturuuu/types';
import type { RequestCookie } from 'next/dist/compiled/@edge-runtime/cookies';
import type { ReadonlyRequestCookies } from 'next/dist/server/web/spec-extension/adapters/request-cookies';
import {
  APP_LOGOUT_COOKIE_NAME,
  readBearerToken,
  requestCarriesAppSessionCredential,
} from '../app-session-credentials';
import { resolveTrustedForwardedHost } from '../forwarded-host';
import {
  getSupabaseAuthCookieSession,
  sanitizeSupabaseAuthCookies,
  withoutAccessOnlySession,
} from './auth-cookie-sanitizer';
import {
  checkEnvVariables,
  getSupabaseAuthCookieUrls,
  getSupabaseCookieOptions,
  type SupabaseCookie,
} from './common';
import {
  ENDED_SESSIONS_COOKIE_NAME,
  endedSessionsCookieOptions,
  readEndedSessions,
  recordEndedSessions,
  updateEndedSessions,
} from './ended-sessions';
import { checkSecretEnvVariables } from '#secret-env';
import {
  wrapDirectClientForProxyOnlyTables,
  wrapRequestClientForProxyOnlyTables,
} from './protected-tables';
import { hasMovedToAnotherAccount } from './moved-account';
import { sessionUserAgentHeaders } from './session-user-agent';

const SUPABASE_SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 400;

function createCookieHandler(
  cookieStore: ReadonlyRequestCookies,
  url: string,
  cookieOptions: ReturnType<typeof getSupabaseCookieOptions>,
  signingOut: () => boolean
): {
  getAll(): RequestCookie[];
  setAll(cookiesToSet: SupabaseCookie[]): Promise<void>;
} {
  const authCookieUrls = getSupabaseAuthCookieUrls(url);
  const mirrorCookieOptions = {
    domain: cookieOptions.domain,
    path: cookieOptions.path,
    sameSite: cookieOptions.sameSite,
    secure: cookieOptions.secure,
    ...(cookieOptions.httpOnly ? { httpOnly: true } : {}),
  };

  return {
    getAll() {
      return sanitizeSupabaseAuthCookies(
        cookieStore.getAll(),
        authCookieUrls,
        (name, options) => {
          try {
            cookieStore.set(name, '', {
              ...mirrorCookieOptions,
              ...options,
            });
          } catch {
            // Ignore cookie clearing failures in read-only contexts.
          }
        },
        (name, value) => {
          try {
            cookieStore.set(name, value, {
              ...mirrorCookieOptions,
              maxAge: SUPABASE_SESSION_COOKIE_MAX_AGE_SECONDS,
            });
          } catch {
            // Ignore cookie mirroring failures in read-only contexts.
          }
        }
      );
    },
    async setAll(cookiesToSet: SupabaseCookie[]) {
      // The client found that its session is over. When the browser has moved
      // to another account meanwhile, this late answer must not remove the
      // cookie by name: it now holds the other account's session.
      if (
        !signingOut() &&
        cookiesToSet.every(({ value }) => !value) &&
        (await hasMovedToAnotherAccount(
          cookieStore.getAll(),
          authCookieUrls,
          () => createAdminClient({ noCookie: true })
        ))
      )
        return;
      try {
        withoutAccessOnlySession(
          cookiesToSet,
          cookieStore.getAll(),
          authCookieUrls
        ).forEach(({ name, value, options }) => {
          cookieStore.set(name, value, options);
        });
      } catch {
        // The `setAll` method was called from a Server Component.
        // This can be ignored if you have middleware refreshing
        // user sessions.
      }
    },
  };
}

function extractForwardedHeaderValue(value: string | null) {
  return (
    value
      ?.split(',')
      .map((entry) => entry.trim())
      .find(Boolean) ?? null
  );
}

function resolveRequestUrlFromHeaders(
  headerStore: Pick<Headers, 'get'>
): string | null {
  // A client-supplied X-Forwarded-Host must not pick the auth cookie domain:
  // honour it only for a configured origin, otherwise use the request Host.
  const forwardedHost = resolveTrustedForwardedHost(
    headerStore.get('x-forwarded-host')
  );
  const host =
    forwardedHost ?? extractForwardedHeaderValue(headerStore.get('host'));

  if (!host || /[\r\n]/u.test(host)) {
    return null;
  }

  const forwardedProto =
    (forwardedHost
      ? extractForwardedHeaderValue(headerStore.get('x-forwarded-proto'))
      : null) ?? 'https';
  const protocol = forwardedProto.replace(/:$/u, '').toLowerCase();

  return `${protocol === 'http' ? 'http' : 'https'}://${host}`;
}

async function getRequestUrlFromHeaders() {
  try {
    // Import `next/headers` lazily so this module's static graph stays free of
    // it. Otherwise any importer (e.g. the Next proxy/middleware bundle) drags
    // in `next/headers` and Turbopack fails the build ("only available in
    // Server Components"). The dynamic import resolves fine in App Router
    // contexts where this code actually runs.
    const { headers } = await import('next/headers');
    return resolveRequestUrlFromHeaders(await headers());
  } catch {
    return null;
  }
}

function resolveRequestUrlFromRequest(
  request: Pick<Request, 'headers'> & Partial<Pick<Request, 'url'>>
) {
  return resolveRequestUrlFromHeaders(request.headers) ?? request.url ?? null;
}

async function readIncomingHeaderStore() {
  try {
    const { headers } = await import('next/headers');
    return await headers();
  } catch {
    return null;
  }
}

/**
 * The exact "no request scope" errors `cookies()` throws in Next.js and
 * vinext. Anchored so dynamic-usage, prerender and "use cache" signals, which
 * can quote these words, are rethrown.
 */
const MISSING_REQUEST_SCOPE =
  /^(?:`cookies` was called outside a request scope\.(?: Read more: https:\/\/nextjs\.org\/docs\/messages\/next-dynamic-api-wrong-context)?|cookies\(\) can only be called from a Server Component, Route Handler, or Server Action\.)$/u;

/**
 * The service-role client never reads or writes cookies or request headers, so
 * no user session can attach to it. `cookies()` still runs so a rendered route
 * stays dynamic, but a streamed response body can outlive the request scope
 * (vinext releases it when the handler returns its Response), and the client
 * must stay usable there.
 */
async function createServiceRoleServerClient<T>(): Promise<SupabaseClient<T>> {
  const { url, key } = checkSecretEnvVariables();
  const { cookies } = await import('next/headers');
  try {
    await cookies();
  } catch (error) {
    if (!(error instanceof Error && MISSING_REQUEST_SCOPE.test(error.message)))
      throw error;
  }
  return createServerClient<T>(url, key, {
    cookieOptions: getSupabaseCookieOptions(url),
    cookies: { getAll: () => [] as SupabaseCookie[], setAll() {} },
  });
}

async function createGenericClient<T = Database>(
  isAdmin: boolean,
  requestUrl?: string | URL | null,
  headerStore?: { get(name: string): string | null }
): Promise<SupabaseClient<T>> {
  if (isAdmin) return createServiceRoleServerClient<T>();
  const { url, key } = checkEnvVariables();
  // Lazy `next/headers` import — see getRequestUrlFromHeaders above. Keeps the
  // static module graph clean so middleware/proxy consumers build under Turbopack.
  const { cookies } = await import('next/headers');
  // Outside a request scope this throws: the session client has no fallback.
  const cookieStore = await cookies();
  const incomingHeaders = headerStore ?? (await readIncomingHeaderStore());
  if (
    incomingHeaders
      ?.get('cookie')
      ?.split(';')
      .some((part) => part.trim() === `${APP_LOGOUT_COOKIE_NAME}=1`)
  )
    return createNoCookieAnonProxyClient<T>();
  const resolvedRequestUrl = requestUrl ?? (await getRequestUrlFromHeaders());
  const cookieOptions = getSupabaseCookieOptions(url, resolvedRequestUrl);
  const sessionHeaders = sessionUserAgentHeaders(incomingHeaders);
  let signOuts = 0;
  const client = createServerClient<T>(url, key, {
    ...(sessionHeaders ? { global: { headers: sessionHeaders } } : {}),
    cookieOptions,
    cookies: createCookieHandler(
      cookieStore,
      url,
      cookieOptions,
      () => signOuts > 0
    ),
  });
  const signOut = client.auth?.signOut?.bind(client.auth);
  if (signOut)
    client.auth.signOut = async (options) => {
      signOuts += 1;
      try {
        return await signOut(options);
      } finally {
        signOuts -= 1;
      }
    };
  recordEndedSessions(client.auth, {
    currentSession: () =>
      getSupabaseAuthCookieSession(
        cookieStore.getAll(),
        getSupabaseAuthCookieUrls(url)
      ),
    update: (change) => {
      const value = updateEndedSessions(
        readEndedSessions(cookieStore.getAll()),
        change
      );
      if (value === null) return;
      try {
        cookieStore.set(
          ENDED_SESSIONS_COOKIE_NAME,
          value,
          endedSessionsCookieOptions(cookieOptions)
        );
      } catch {
        // Server Components cannot write cookies; they do not sign out.
      }
    },
  });
  return client;
}

function createRequestAdminProxyClient<T = Database>(): SupabaseClient<T> {
  const { url, key } = checkSecretEnvVariables();

  return createBrowserClient<T>(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

function createNoCookieAnonProxyClient<T = Database>(): SupabaseClient<T> {
  const { url, key } = checkEnvVariables({ useSecretKey: false });

  return createBrowserClient<T>(url, key, {
    global: {
      headers: {
        Authorization: `Bearer ${key}`,
      },
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * The access token a request client is built from. Code that reads the same
 * credential by name (to verify its claims, say) uses this, so that it can
 * never read a header value the client itself did not authenticate with.
 */
export function getBearerAccessToken(request: Pick<Request, 'headers'>) {
  return readBearerToken(request.headers) ?? undefined;
}

/**
 * Reads the same credential list as the app-session resolver in
 * `@tuturuuu/auth`, so every request it can resolve to an app-session actor
 * gets the isolated client and never a Supabase session for another user.
 */
function requestHasAppSessionAuth(request: Pick<Request, 'headers'>) {
  return (
    request.headers
      .get('cookie')
      ?.split(';')
      .some((part) => part.trim() === `${APP_LOGOUT_COOKIE_NAME}=1`) ||
    requestCarriesAppSessionCredential(request)
  );
}

const appSessionIsolatedClients = new WeakSet<object>();

function createAppSessionIsolatedRequestClient<T = Database>() {
  const client = wrapRequestClientForProxyOnlyTables(
    createNoCookieAnonProxyClient<T>(),
    createRequestAdminProxyClient<T>()
  );
  appSessionIsolatedClients.add(client);
  return client;
}

/**
 * True for the anonymous client `createClient(request)` returns to a request
 * that carries an app-session credential or the app logout fence. It holds no
 * Supabase session, so it cannot act as a user other than the resolved actor.
 */
export function isAppSessionIsolatedClient(client: unknown) {
  return (
    typeof client === 'object' &&
    client !== null &&
    appSessionIsolatedClients.has(client)
  );
}

export function createAdminClient<T = Database>({
  noCookie = false,
  auditActorId,
  fetch,
}: {
  noCookie?: boolean;
  /** Verified server-side actor; never copy this from an incoming header. */
  auditActorId?: string;
  fetch?: typeof globalThis.fetch;
} = {}): SupabaseClient<T> | Promise<SupabaseClient<T>> {
  if (fetch !== undefined && noCookie !== true) {
    throw new Error('Scoped admin fetch requires noCookie: true');
  }
  if (auditActorId !== undefined) {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        auditActorId
      )
    ) {
      throw new Error('Invalid audit actor id');
    }
    const { url, key } = checkSecretEnvVariables();
    return createBrowserClient<T>(url, key, {
      isSingleton: false,
      global: {
        headers: { 'x-ttr-audit-actor-id': auditActorId },
        ...(fetch !== undefined ? { fetch } : {}),
      },
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });
  }
  if (fetch !== undefined) {
    const { url, key } = checkSecretEnvVariables();
    return createBrowserClient<T>(url, key, {
      isSingleton: false,
      global: { fetch },
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });
  }
  if (noCookie) {
    const { url, key } = checkSecretEnvVariables();
    return createBrowserClient<T>(url, key);
  }

  return createGenericClient<T>(true);
}

export function createAnonClient<T = Database>():
  | SupabaseClient<T>
  | Promise<SupabaseClient<T>> {
  const { url, key } = checkEnvVariables({ useSecretKey: false });
  return createBrowserClient<T>(url, key, {
    global: {
      headers: {
        Authorization: `Bearer ${key}`,
      },
    },
    // disable client-side session behaviors in server functions
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Create a Supabase client for server-side use.
 *
 * Without arguments, authenticates via cookies (standard web flow).
 * When a `request` is passed, the function first checks for a
 * `Bearer` token in the `Authorization` header and, if present,
 * creates a client using that token (mobile / API flow). This keeps
 * RLS intact because the user's JWT is forwarded to Supabase.
 */
export async function createClient<T = Database>(
  request?: Pick<Request, 'headers'> & Partial<Pick<Request, 'url'>>
): Promise<SupabaseClient<T>> {
  // Check for Bearer token in request headers (mobile / API callers).
  if (request) {
    if (requestHasAppSessionAuth(request)) {
      return createAppSessionIsolatedRequestClient<T>();
    }

    const accessToken = getBearerAccessToken(request);

    if (accessToken) {
      const { url, key } = checkEnvVariables({ useSecretKey: false });
      const userClient = createBrowserClient<T>(url, key, {
        global: {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        },
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
      });

      return wrapRequestClientForProxyOnlyTables(
        userClient,
        createRequestAdminProxyClient<T>()
      );
    }

    const userClient = await createGenericClient<T>(
      false,
      resolveRequestUrlFromRequest(request),
      request.headers
    );

    return wrapRequestClientForProxyOnlyTables(
      userClient,
      createRequestAdminProxyClient<T>()
    );
  }

  // Fall back to cookie-based auth (web browser flow).
  return wrapDirectClientForProxyOnlyTables(
    await createGenericClient<T>(false)
  );
}

/**
 * Create a dynamic Supabase client for server-side use.
 *
 * Without arguments, authenticates via cookies (standard web flow).
 * When a `request` is passed, the function first checks for a
 * `Bearer` token in the `Authorization` header and, if present,
 * creates a client using that token (mobile / API flow). This keeps
 * RLS intact because the user's JWT is forwarded to Supabase.
 */
export async function createDynamicClient<T = Database>(
  request?: Pick<Request, 'headers'> & Partial<Pick<Request, 'url'>>
): Promise<SupabaseClient<T>> {
  // Check for Bearer token in request headers (mobile / API callers).
  if (request) {
    if (requestHasAppSessionAuth(request)) {
      return createAppSessionIsolatedRequestClient<T>();
    }

    const accessToken = getBearerAccessToken(request);

    if (accessToken) {
      const { url, key } = checkEnvVariables({ useSecretKey: false });
      const userClient = createBrowserClient<T>(url, key, {
        global: {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        },
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
      });

      return wrapRequestClientForProxyOnlyTables(
        userClient,
        createRequestAdminProxyClient<T>()
      );
    }

    const userClient = await createGenericClient<T>(
      false,
      resolveRequestUrlFromRequest(request),
      request.headers
    );

    return wrapRequestClientForProxyOnlyTables(
      userClient,
      createRequestAdminProxyClient<T>()
    );
  }

  // Fall back to cookie-based auth (web browser flow).
  return wrapDirectClientForProxyOnlyTables(
    await createGenericClient<T>(false)
  );
}

/**
 * Create a Supabase client that does NOT read or write cookies.
 * Useful for server-side operations (e.g. verifyOtp in cross-app auth)
 * where you need session tokens returned in the response body
 * rather than set as cookies.
 */
export function createDetachedClient<T = Database>(options?: {
  userAgent?: string | null;
}): SupabaseClient<T> {
  const { url, key } = checkEnvVariables({ useSecretKey: false });
  const sessionHeaders = sessionUserAgentHeaders(
    new Headers({ 'user-agent': options?.userAgent ?? '' })
  );
  return createServerClient<T>(url, key, {
    ...(sessionHeaders ? { global: { headers: sessionHeaders } } : {}),
    cookieOptions: getSupabaseCookieOptions(url),
    cookies: {
      getAll() {
        return [] as SupabaseCookie[];
      },
      setAll(_: SupabaseCookie[]) {},
    },
  });
}

export async function createDynamicAdminClient(): Promise<SupabaseClient<any>> {
  const { url, key } = checkSecretEnvVariables();
  return createServerClient(url, key, {
    cookieOptions: getSupabaseCookieOptions(url),
    cookies: {
      getAll() {
        return [] as SupabaseCookie[];
      },

      setAll(_: SupabaseCookie[]) {},
    },
  });
}

export {
  createAccountSwitchAuth,
  clearAccountSwitchSession,
} from './account-switch-auth';

export { endSessions, type SessionTokens } from './end-sessions';
