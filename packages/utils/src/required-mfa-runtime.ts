import { createHash } from 'node:crypto';
import {
  hasUnclearCredential,
  readBearerToken,
} from '@tuturuuu/supabase/app-session-credentials';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { type NextRequest, NextResponse } from 'next/server';
import { verifyAppCoordinationToken } from './app-coordination-token';
import { guardRejection } from './guard-rejection';
import {
  getRequestVerifiedUser,
  isRetryableAuthError,
  type VerifiedUserResult,
} from './request-verified-user';
import { accountAssuranceCredentials } from './required-mfa-credentials';
import { isAccountAssuranceExemptPath } from './required-mfa-proxy';
import { checkRequiredAccountMfa } from './required-mfa-request';
import {
  assuranceUnavailable,
  refuseUnclearCredential,
  refuseUnsettledSession,
  unauthenticated,
} from './required-mfa-session-state';

type RequestIdentity = Pick<NextRequest, 'headers' | 'url'> &
  Partial<Pick<NextRequest, 'method' | 'nextUrl'>>;
type RequestAssurance = {
  response: NextResponse | null;
  bearerUser: SupabaseUser | null;
  sessionIdentities: SessionIdentity[] | null;
};
/** A verified cookie credential's user; `targetApp` is set for app tokens. */
type SessionIdentity = { userId: string; targetApp?: string };
type RequestAssuranceListeners = {
  /** Receives the one user every counted verified cookie credential resolves
   * to, for a request without an Authorization header. */
  onVerifiedSessionActor?: (userId: string) => void;
  /** App tokens count toward the session actor only when their `target_app`
   * is listed. Unset counts every verified app token. Every credential is
   * still MFA-checked either way. */
  sessionActorTargetApps?: readonly string[];
};
function sessionActor(
  identities: SessionIdentity[],
  targetApps: readonly string[] | undefined
) {
  const users = new Set<string>();
  for (const { userId, targetApp } of identities)
    if (!targetApp || !targetApps || targetApps.includes(targetApp))
      users.add(userId);
  const [user] = users;
  return users.size === 1 ? user : null;
}
type CachedRequestAssurance = {
  fingerprint: string;
  pending: Promise<RequestAssurance>;
  verified: RequestAssurance | null;
};
const requestAssurance = new WeakMap<object, CachedRequestAssurance>();
function fingerprint(request: RequestIdentity) {
  return createHash('sha256')
    .update(request.nextUrl?.href ?? request.url)
    .update('\0')
    .update(request.method ?? '')
    .update('\0')
    .update(request.headers.get('authorization') ?? '')
    .update('\0')
    .update(request.headers.get('cookie') ?? '')
    .digest('hex');
}
/** Only an exact in-process request with unchanged credentials can reuse assurance.
 * Next proxy/route boundaries may create a different object and must verify again. */
export function getVerifiedMfaBearerUser(
  request: RequestIdentity
): SupabaseUser | null {
  const cached = requestAssurance.get(request);
  if (
    !readBearerToken(request.headers) ||
    !cached ||
    cached.fingerprint !== fingerprint(request) ||
    cached.verified?.response
  )
    return null;
  return cached.verified?.bearerUser ?? null;
}
export async function enforceRequiredMfaRequest(
  request: NextRequest,
  onVerifiedBearerActor?: (userId: string) => void,
  listeners: RequestAssuranceListeners = {}
) {
  const identity = fingerprint(request);
  let cached = requestAssurance.get(request);
  if (!cached || cached.fingerprint !== identity) {
    const entry: CachedRequestAssurance = {
      fingerprint: identity,
      pending: Promise.resolve<RequestAssurance>({
        response: null,
        bearerUser: null,
        sessionIdentities: null,
      }),
      verified: null,
    };
    entry.pending = (async () => {
      let bearerUser: SupabaseUser | null = null;
      let sessionIdentities: SessionIdentity[] | null = null;
      const response = await enforceUncachedRequiredMfaRequest(
        request,
        (user) => {
          bearerUser = user;
        },
        (identities) => {
          sessionIdentities = identities;
        }
      );
      const result = {
        response,
        bearerUser: response ? null : bearerUser,
        sessionIdentities: response ? null : sessionIdentities,
      };
      entry.verified = result;
      return result;
    })();
    requestAssurance.set(request, entry);
    cached = entry;
  }
  const result = await cached.pending;
  if (fingerprint(request) !== identity) return unauthenticated(request);
  if (!result.response && result.bearerUser)
    onVerifiedBearerActor?.(result.bearerUser.id);
  const actor =
    !result.response && result.sessionIdentities
      ? sessionActor(result.sessionIdentities, listeners.sessionActorTargetApps)
      : null;
  if (actor) listeners.onVerifiedSessionActor?.(actor);
  return result.response;
}

/** Check every usable cookie identity, so downstream target-app fallback cannot
 * borrow another session's assurance. Cookie-only legacy handlers can ignore a
 * Bearer header, so ambient credentials must be checked as well. A Bearer value
 * or session cookie with more than one reading is unauthenticated. A stored
 * session that the handler could still renew is refused as unavailable, and one
 * without a usable access token as unauthenticated, because neither says who
 * the handler would act for.
 */
async function enforceUncachedRequiredMfaRequest(
  request: NextRequest,
  onVerifiedBearerUser: (user: SupabaseUser) => void,
  onVerifiedSessionIdentities: (identities: SessionIdentity[]) => void
) {
  if (
    request.method === 'OPTIONS' ||
    isAccountAssuranceExemptPath(request.nextUrl.pathname, request.method)
  )
    return null;
  if (hasUnclearCredential(request.headers))
    return refuseUnclearCredential(request);
  const unsettled = refuseUnsettledSession(request);
  if (unsettled) return unsettled;
  const credentials = accountAssuranceCredentials(request);
  const bearer = readBearerToken(request.headers);
  if (!credentials.length) return null;
  try {
    const admin = (await createAdminClient({
      noCookie: true,
    })) as TypedSupabaseClient;
    const sessionIdentities: SessionIdentity[] = [];
    for (const token of credentials) {
      let userId: string;
      let targetApp: string | undefined;
      let providerUser: SupabaseUser | null = null;
      let providerVerification: Promise<VerifiedUserResult> | undefined;
      // One server-revalidated lookup per request and credential, shared with
      // the session refresh that ran earlier on this same request object.
      const getProviderUser = () =>
        (providerVerification ??= getRequestVerifiedUser(request, token, () =>
          admin.auth.getUser(token)
        ));
      const appToken = token.startsWith('ttr_app_');
      if (appToken) {
        const verified = verifyAppCoordinationToken(token);
        if (!verified.ok) {
          if (bearer === token) return unauthenticated(request);
          continue; // An invalid or expired ambient app cookie adds no identity.
        }
        userId = verified.claims.sub;
        targetApp = verified.claims.target_app;
      } else {
        const result = await getProviderUser();
        if (isRetryableAuthError(result.error))
          return assuranceUnavailable(request);
        if (result.error || !result.data.user) return unauthenticated(request);
        userId = result.data.user.id;
        providerUser = result.data.user;
      }
      const result = await checkRequiredAccountMfa(
        request,
        {
          createAdminClient: async () => admin,
          createUserClient: async () =>
            ({
              auth: {
                getUser: getProviderUser,
                getClaims: () => admin.auth.getClaims(token),
              },
            }) as unknown as TypedSupabaseClient,
          nowSeconds: () => Math.floor(Date.now() / 1000),
          getAppTokenUser: (id) =>
            getRequestVerifiedUser(request, token, () =>
              admin.auth.admin.getUserById(id)
            ),
        },
        { userId, appToken: appToken ? token : undefined }
      );
      if (result.status === 'invalid') return unauthenticated(request);
      if (result.status !== 'allowed') {
        return guardRejection(
          request,
          NextResponse.json(
            {
              code:
                result.status === 'required'
                  ? 'MFA_REQUIRED'
                  : 'AUTH_UNAVAILABLE',
              error:
                result.status === 'required'
                  ? 'MFA verification required'
                  : 'Unable to verify account security',
            },
            {
              status: result.status === 'required' ? 403 : 503,
              headers: {
                'Cache-Control': 'no-store',
                'X-Tuturuuu-Auth-Assurance': result.status,
              },
            }
          ),
          result.status === 'required'
            ? 'auth-assurance-required'
            : 'auth-assurance-unavailable'
        );
      }
      if (!appToken && bearer === token && providerUser)
        onVerifiedBearerUser(providerUser);
      sessionIdentities.push({ userId, targetApp });
    }
    if (!request.headers.has('authorization'))
      onVerifiedSessionIdentities(sessionIdentities);
    return null;
  } catch {
    return assuranceUnavailable(request);
  }
}
