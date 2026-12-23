import type { AppCoordinationTokenClaims } from '@tuturuuu/auth/app-coordination';
import {
  APP_SESSION_SCOPE,
  type AppSessionTargetApp,
  getAppSessionClaimsFromRequest,
  getAppSessionUserFromRequest,
} from '@tuturuuu/auth/app-session';
import { hasAppLogoutFence } from '@tuturuuu/auth/app-session-core';
import {
  getCurrentUserProfile,
  withForwardedInternalApiAuth,
} from '@tuturuuu/internal-api';
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import type { SignedInLoaderTiming } from '@tuturuuu/utils/signed-in-loader-timing';

export interface SatelliteAuthRequestOptions {
  request: Pick<Request, 'headers'>;
  targetApp?: AppSessionTargetApp;
  getSupabaseSessionUser: () => Promise<SupabaseUser | null>;
}

function createSupabaseBackedAppSession(
  user: SupabaseUser,
  targetApp?: AppSessionTargetApp
): AppCoordinationTokenClaims {
  const nowSeconds = Math.floor(Date.now() / 1000);

  return {
    aud: 'tuturuuu-api',
    email: user.email ?? null,
    exp: nowSeconds + 3600,
    iat: nowSeconds,
    iss: 'tuturuuu',
    jti: `supabase:${user.id}:${nowSeconds}`,
    origin_app: 'web',
    scopes: [APP_SESSION_SCOPE],
    sub: user.id,
    target_app: targetApp ?? 'web',
    typ: 'app_coordination',
  };
}

export async function getSatelliteAppSessionFromRequest({
  request,
  targetApp,
  getSupabaseSessionUser,
}: SatelliteAuthRequestOptions) {
  if (hasAppLogoutFence(request)) return null;
  const requestHeaders = request.headers;
  const appSession = getAppSessionClaimsFromRequest(
    { headers: requestHeaders },
    targetApp ? { targetApp } : {}
  );

  if (appSession) {
    return appSession;
  }

  const supabaseUser = await getSupabaseSessionUser();

  return supabaseUser?.id
    ? createSupabaseBackedAppSession(supabaseUser, targetApp)
    : null;
}

export async function getSatelliteAppSessionUserFromRequest({
  request,
  targetApp,
  getSupabaseSessionUser,
}: SatelliteAuthRequestOptions) {
  if (hasAppLogoutFence(request)) return null;
  const requestHeaders = request.headers;
  const appSessionUser = getAppSessionUserFromRequest(
    { headers: requestHeaders },
    targetApp ? { targetApp } : {}
  );

  if (appSessionUser) {
    return appSessionUser;
  }

  const supabaseUser = await getSupabaseSessionUser();

  return supabaseUser?.id ? supabaseUser : null;
}

/**
 * The session's confirmed Auth email, read without the central profile.
 * Every app-session mint (the proxy re-mint and the cross-app exchange) stores
 * the confirmed Auth email; the Supabase fallback keeps only a confirmed one.
 */
export async function getSatelliteConfirmedSessionEmailFromRequest({
  request,
  targetApp,
  getSupabaseSessionUser,
}: SatelliteAuthRequestOptions): Promise<string | null> {
  if (hasAppLogoutFence(request)) return null;
  const appSession = getAppSessionClaimsFromRequest(
    { headers: request.headers },
    targetApp ? { targetApp } : {}
  );
  if (appSession) return appSession.email?.trim().toLowerCase() || null;

  const supabaseUser = await getSupabaseSessionUser();
  if (!supabaseUser?.email_confirmed_at) return null;
  return supabaseUser.email?.trim().toLowerCase() || null;
}

/**
 * The current user and where it came from. `profileRead` is true only when
 * the central profile read answered; a session fallback (Supabase metadata or
 * bare app-session claims) is not a saved profile.
 */
export interface SatelliteCurrentUserRead {
  user: WorkspaceUser | null;
  profileRead: boolean;
}

const noUser = (): SatelliteCurrentUserRead => ({
  user: null,
  profileRead: false,
});

export async function readSatelliteCurrentUserFromRequest({
  request,
  targetApp,
  getSupabaseSessionUser,
  signal,
  timing,
}: SatelliteAuthRequestOptions & {
  /** Ends the profile read early; the session fallback then answers. */
  signal?: AbortSignal;
  timing?: SignedInLoaderTiming;
}): Promise<SatelliteCurrentUserRead> {
  if (hasAppLogoutFence(request)) return noUser();
  const requestHeaders = request.headers;
  const appSession = getAppSessionClaimsFromRequest(
    {
      headers: requestHeaders,
    },
    targetApp ? { targetApp } : {}
  );

  const supabaseUserPromise = timing
    ? timing.measure('profile-session', getSupabaseSessionUser)
    : getSupabaseSessionUser();
  if (!appSession && !(await supabaseUserPromise)) {
    return noUser();
  }

  const readProfile = () =>
    getCurrentUserProfile(
      timing || signal
        ? withForwardedInternalApiAuth(requestHeaders, {
            ...(signal && { signal }),
            ...(timing && {
              fetch: (input, init) =>
                timing.measure('profile-fetch', () => fetch(input, init)),
            }),
          })
        : withForwardedInternalApiAuth(requestHeaders)
    );
  try {
    // A verified app session can start the centrally authorized read while
    // Supabase revalidation resolves the existing fallback profile.
    const [profile] = await Promise.all([
      timing ? timing.measure('profile-api', readProfile) : readProfile(),
      supabaseUserPromise,
    ]);

    const user: WorkspaceUser = {
      avatar_url: profile.avatar_url,
      created_at: profile.created_at,
      default_workspace_id: profile.default_workspace_id,
      display_name: profile.display_name,
      email: profile.email,
      full_name: profile.full_name,
      id: profile.id,
      name: profile.display_name ?? profile.full_name ?? undefined,
      new_email: profile.new_email,
    };
    return { user, profileRead: true };
  } catch {
    const supabaseUser = await supabaseUserPromise;
    if (supabaseUser) {
      const user: WorkspaceUser = {
        avatar_url: supabaseUser.user_metadata?.avatar_url ?? null,
        created_at: supabaseUser.created_at ?? null,
        display_name: supabaseUser.user_metadata?.display_name ?? null,
        email: supabaseUser.email,
        full_name: supabaseUser.user_metadata?.full_name ?? null,
        id: supabaseUser.id,
        name:
          supabaseUser.user_metadata?.display_name ??
          supabaseUser.user_metadata?.full_name ??
          supabaseUser.email,
        new_email: null,
      };
      return { user, profileRead: false };
    }

    if (!appSession) {
      return noUser();
    }

    return {
      user: { email: appSession.email, id: appSession.sub },
      profileRead: false,
    };
  }
}

const DEFERRED_PROFILE_LIMIT_MS = 10_000;

/**
 * Starts the current-user read without waiting for the central profile, so a
 * page can be sent first. Settles once the session is checked: that check may
 * renew session cookies, which only an unsent response can carry. `read` never
 * rejects. Call it for a page whose access checks also finish before sending,
 * and pass `read` through `satelliteUserForActor`.
 */
export async function deferSatelliteCurrentUserFromRequest(
  options: SatelliteAuthRequestOptions & { timing?: SignedInLoaderTiming }
): Promise<{ read: Promise<SatelliteCurrentUserRead> }> {
  if (hasAppLogoutFence(options.request))
    return { read: Promise.resolve(noUser()) };
  const session = options.getSupabaseSessionUser();
  const read = readSatelliteCurrentUserFromRequest({
    ...options,
    getSupabaseSessionUser: () => session,
    signal: AbortSignal.timeout(DEFERRED_PROFILE_LIMIT_MS),
  }).catch(noUser);
  await session.catch(() => undefined);
  return { read };
}

/** Drops a profile that belongs to another identity than the page's actor. */
export async function satelliteUserForActor(
  read: Promise<SatelliteCurrentUserRead>,
  actorId: string
): Promise<SatelliteCurrentUserRead> {
  const result = await read;
  return result.user?.id === actorId ? result : noUser();
}

export async function getSatelliteCurrentUserFromRequest(
  options: SatelliteAuthRequestOptions & { timing?: SignedInLoaderTiming }
): Promise<WorkspaceUser | null> {
  return (await readSatelliteCurrentUserFromRequest(options)).user;
}

const JSON_NUMBER_PATTERN =
  /^[\t\n\r ]*-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?[\t\n\r ]*$/u;

/**
 * Whether a login `refresh` query parameter requests a cross-app session
 * refresh instead of redirecting straight to `next`.
 *
 * Accepts numeric `1` and any single string whose RFC 8259 JSON numeric value
 * is `1` (such as `'1'`, `'1.0'`, `'1e0'`, or URL-decoded `'%31'`), matching
 * the exact set of query values that TanStack Router's default `parseSearch`
 * normalizes to `1` so direct SSR, router-normalized navigations, and preloads
 * always agree. Rejects arrays, booleans, empty strings, and other values.
 */
export function isRefreshRequested(value: unknown): boolean {
  if (value === 1) return true;
  if (typeof value !== 'string' || !JSON_NUMBER_PATTERN.test(value)) {
    return false;
  }
  return Number(value) === 1;
}
