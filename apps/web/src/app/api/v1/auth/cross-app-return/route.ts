import {
  getAppSessionClaimsFromRequest,
  hasAppLogoutFence,
  verifyAppSessionToken,
} from '@tuturuuu/auth/app-session-core';
import {
  createAccountSwitchAuth,
  createDetachedClient,
} from '@tuturuuu/supabase/next/server';
import { requiresWorkerRedeemProof } from '@tuturuuu/auth/app-redeem-proof';
import { connection, type NextRequest, NextResponse } from 'next/server';
import {
  type ReportHandoffFailure,
  withAuthHandoffDiagnostics,
} from '@/lib/auth/handoff-diagnostics';
import { withRequestLogDrain } from '@/lib/infrastructure/log-drain';
import {
  createCrossAppReturn,
  HANDOFF_NO_STORE,
  isDocumentNavigation,
  ROUTE,
} from './issue-return';
import {
  decodeReturnUrl,
  mapConfiguredUrlToApp,
  resolveTargetApp,
} from './return-target';

export async function POST(request: NextRequest) {
  return withRequestLogDrain({ request, route: ROUTE }, () =>
    withAuthHandoffDiagnostics(ROUTE, async (fail) =>
      createCrossAppReturn(
        request,
        fail,
        await request.json().catch(() => null)
      )
    )
  );
}

/** Sign-in parameters that need the login page's own interaction. */
const INTERACTIVE_LOGIN_PARAMS = ['confirmAccount', 'multiAccount'] as const;

function redirectTo(location: string) {
  return new NextResponse(null, {
    status: 303,
    headers: {
      'Cache-Control': 'no-store',
      Location: location,
      'Referrer-Policy': 'no-referrer',
    },
  });
}

/**
 * Signed-in continue for a registered first-party app: the satellite sends
 * the browser here instead of to `/login`. When the Tuturuuu session already
 * satisfies everything the login page would check, the handoff is minted
 * server-side and the browser goes straight back to the app's
 * `/verify-token`, so no sign-in page renders. Anything else, including no
 * session, a second-factor step-up, an account choice or a non-first-party
 * return, falls back to `/login` with the same parameters. Only a top-level
 * navigation continues, the same request the login page itself would turn
 * into a handoff.
 */
async function continueSignedInReturn(
  request: NextRequest,
  fail: ReportHandoffFailure
) {
  const params = request.nextUrl.searchParams;
  const login = new URL('/login', request.nextUrl.origin);
  login.search = request.nextUrl.search;
  const fallback = () => redirectTo(login.toString());

  const returnUrl = params.get('returnUrl');
  if (!returnUrl) return fallback();
  if (!isDocumentNavigation(request)) {
    if (
      !requiresWorkerRedeemProof(
        mapConfiguredUrlToApp(decodeReturnUrl(returnUrl))?.targetApp ?? ''
      )
    )
      return fallback();
    return NextResponse.json(
      { error: 'Forbidden' },
      {
        status: 403,
        headers: HANDOFF_NO_STORE,
      }
    );
  }
  if (INTERACTIVE_LOGIN_PARAMS.some((name) => params.has(name)))
    return fallback();
  const target = await resolveTargetApp(decodeReturnUrl(returnUrl), request);
  // Only Worker-only targets continue here: their handoff is bound to the
  // browser's PKCE verifier and redeemable only with the Worker's proof, so
  // a token in this Location is useless anywhere else, including a
  // development origin in the registry. Web's own returns and every other
  // app keep the sign-in page.
  if (
    target?.kind !== 'internal' ||
    !target.requiresToken ||
    !requiresWorkerRedeemProof(target.targetApp)
  )
    return fallback();

  const rawMfaMaxAge = params.get('mfaMaxAge');
  const response = await createCrossAppReturn(request, fail, {
    // Used only while a transaction is not required and none is present.
    codeChallenge: params.get('code_challenge') ?? undefined,
    codeChallengeMethod: params.get('code_challenge_method') ?? undefined,
    expectedUserId: params.get('expectedUserId') ?? undefined,
    ...(rawMfaMaxAge === null ? {} : { mfaMaxAge: Number(rawMfaMaxAge) }),
    returnUrl,
  });
  if (!response.ok) {
    if (
      !params.has('expectedUserId') &&
      (response.status === 401 || response.status === 403)
    ) {
      const body: unknown = await response
        .clone()
        .json()
        .catch(() => null);
      if (
        response.status === 401 ||
        (body &&
          typeof body === 'object' &&
          'code' in body &&
          body.code === 'MFA_REQUIRED')
      )
        return fallback();
    }
    return response;
  }
  const body = (await response.json().catch(() => null)) as {
    returnUrl?: unknown;
  } | null;
  return typeof body?.returnUrl === 'string'
    ? redirectTo(body.returnUrl)
    : fallback();
}

export async function GET(request: NextRequest) {
  await connection();
  return withRequestLogDrain({ request, route: ROUTE }, () =>
    withAuthHandoffDiagnostics(ROUTE, (fail) =>
      continueSignedInReturn(request, fail)
    )
  );
}

// The apex Worker forwards the path-scoped cookie for this check only.
// Never return an identifier or turn a HEAD into a GET that mints a handoff.
export async function HEAD(request: NextRequest) {
  await connection();
  const answer = (status: number) =>
    new NextResponse(null, { status, headers: HANDOFF_NO_STORE });
  const token = request.cookies.get('__Secure-worlds_session')?.value;
  if (
    !token ||
    hasAppLogoutFence(request) ||
    request.headers.has('authorization')
  )
    return answer(401);
  const session = verifyAppSessionToken(token, { targetApp: 'worlds' });
  if (!session.ok) return answer(401);
  const { sub } = session.claims;
  const web = getAppSessionClaimsFromRequest(request, { targetApp: 'web' });
  if (web && web.sub !== sub) return answer(401);
  // A Worker subrequest cannot deliver rotated provider cookies to the
  // browser. Read the sanitized session without refreshing, then ask the
  // provider to verify its access token. Only Web navigation may renew it.
  try {
    const reader = await createAccountSwitchAuth(request);
    const current = await reader.readOutgoing();
    if (!current) return answer(401);
    const { data, error } = await createDetachedClient().auth.getUser(
      current.access_token
    );
    if (error)
      return answer(
        error.status === 400 ||
          error.status === 401 ||
          error.status === 403 ||
          error.name === 'AuthSessionMissingError'
          ? 401
          : 503
      );
    return answer(data.user?.id === sub ? 204 : 401);
  } catch {
    return answer(503);
  }
}
