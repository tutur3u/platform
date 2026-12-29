import { getUnclearCredentialCookieNames } from '@tuturuuu/supabase/app-session-credentials';
import { getSupabaseCookieOptions } from '@tuturuuu/supabase/next/common';
import { type NextRequest, NextResponse } from 'next/server';
import { guardRejection } from './guard-rejection';
import { providerCookieState } from './required-mfa-credentials';
import { isAccountAssuranceExemptPath } from './required-mfa-proxy';

type RejectedRequest = Parameters<typeof guardRejection>[0];

export function assuranceUnavailable(request: RejectedRequest) {
  return guardRejection(
    request,
    NextResponse.json(
      {
        code: 'AUTH_UNAVAILABLE',
        error: 'Unable to verify account security',
      },
      {
        status: 503,
        headers: {
          'Cache-Control': 'no-store',
          'X-Tuturuuu-Auth-Assurance': 'unavailable',
        },
      }
    ),
    'auth-assurance-unavailable'
  );
}

export function unauthenticated(request: RejectedRequest) {
  return guardRejection(
    request,
    NextResponse.json(
      { code: 'UNAUTHENTICATED', error: 'Authentication required' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    ),
    'auth-assurance-unauthenticated'
  );
}

/**
 * Refuses a credential with more than one reading. The browser drops the
 * session cookies it cannot use, so the next sign-in starts without them.
 */
export function refuseUnclearCredential(request: NextRequest) {
  const response = unauthenticated(request);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const domain = url && getSupabaseCookieOptions(url, request.nextUrl).domain;
  const secure = request.nextUrl.protocol === 'https:' ? '; Secure' : '';
  // A browser drops a cookie only when the domain matches too, and the session
  // can be stored for this host or for the shared domain.
  for (const name of getUnclearCredentialCookieNames(request.headers))
    for (const scope of domain ? ['', `; Domain=${domain}`] : [''])
      response.headers.append(
        'set-cookie',
        `${name}=; Path=/; Max-Age=0; SameSite=Lax${secure}${scope}`
      );
  return response;
}

/** Refuses a stored session that does not say who the handler would act for. */
export function refuseUnsettledSession(request: NextRequest) {
  const state = providerCookieState(request);
  if (state === 'renewal-due') return assuranceUnavailable(request);
  return state === 'unusable' ? unauthenticated(request) : null;
}

/**
 * Looks at the stored session once more after the request body has been read. A
 * body can take longer than the time the first look left, and the handler must
 * still find a session that no client would renew.
 */
export function recheckStoredSession(request: NextRequest) {
  return request.method === 'OPTIONS' ||
    isAccountAssuranceExemptPath(request.nextUrl.pathname, request.method)
    ? null
    : refuseUnsettledSession(request);
}
