import { createExternalSessionTransfer } from '@/lib/auth/external-session-transfer';
import { UPSKII_APP_ID } from '@/lib/integrations/upskii/constants';
import {
  createMastermindHandoffIssuerProof,
  MASTERMIND_APEX_CALLBACK,
  MASTERMIND_HANDOFF_ISSUER_PARAM,
  requiresWorkerRedeemProof,
  verifyMastermindLoginTransaction,
} from '@tuturuuu/auth/app-redeem-proof';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { extractIPFromRequest } from '@tuturuuu/utils/abuse-protection/edge';
import { aiConsentBrowserOriginTransferFor } from '@tuturuuu/utils/ai-consent-session';
import { MAX_URL_LENGTH } from '@tuturuuu/utils/constants';
import { mfaProofFromVerifiedClaims } from '@tuturuuu/utils/required-mfa-policy';
import { checkRequiredAccountMfa } from '@tuturuuu/utils/required-mfa-request';
import { createMfaTransfer } from '@tuturuuu/utils/required-mfa-transfer';
import { sessionAssuranceFromVerifiedClaims } from '@tuturuuu/utils/session-assurance';
import { createSessionAssuranceTransfer } from '@tuturuuu/utils/session-assurance-transfer';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseCrossAppPkceChallenge } from '@/lib/auth/cross-app-pkce';
import type { ReportHandoffFailure } from '@/lib/auth/handoff-diagnostics';
import {
  mastermindApexCallbackAdmitted,
  mastermindApexCallbackFlag,
  mastermindSignInTransactionRequired,
} from '@/lib/auth/mastermind-signin-transaction';
import { isFreshMfaProof, parseMfaMaxAge } from '@/lib/auth/mfa-proof-age';
import {
  claimMastermindTransaction,
  hasMastermindTransactionParam,
} from './mastermind-transaction';
import {
  buildTokenReturnUrl,
  decodeReturnUrl,
  resolveTargetApp,
} from './return-target';

const returnUrlSchema = z.object({
  codeChallenge: z.string().max(128).optional(),
  codeChallengeMethod: z.string().max(16).optional(),
  /** The account the user confirmed; a different session never mints. */
  expectedUserId: z.string().max(64).optional(),
  shareProfile: z.literal(true).optional(),
  /** The confirmation also showed Upskii's live-class Meet permission. */
  liveClassConsent: z.literal(true).optional(),
  generateToken: z.boolean().optional().default(true),
  /**
   * Seconds: the minted session must carry a second-factor proof no older
   * than this. It only adds a requirement, and only a first-party app may
   * ask; its range is checked below.
   */
  mfaMaxAge: z.unknown().optional(),
  returnUrl: z.string().min(1).max(MAX_URL_LENGTH),
});

export const ROUTE = '/api/v1/auth/cross-app-return';
export const HANDOFF_NO_STORE = { 'Cache-Control': 'private, no-store' };

export function isDocumentNavigation(request: NextRequest) {
  return (
    request.method === 'GET' &&
    request.headers.get('sec-fetch-mode') === 'navigate' &&
    request.headers.get('sec-fetch-dest') === 'document' &&
    !request.headers.has('sec-purpose') &&
    !request.headers.has('purpose') &&
    !request.headers.has('authorization')
  );
}

export async function createCrossAppReturn(
  request: NextRequest,
  fail: ReportHandoffFailure,
  body: unknown
) {
  const parsed = returnUrlSchema.safeParse(body);

  if (!parsed.success) {
    return fail(
      'INVALID_RETURN_URL',
      NextResponse.json({ error: 'Invalid returnUrl' }, { status: 400 })
    );
  }

  const decodedReturnUrl = decodeReturnUrl(parsed.data.returnUrl);
  const target = await resolveTargetApp(decodedReturnUrl, request);

  if (target?.kind === 'registered-origin') {
    const { appName, origin } = target;
    return fail(
      'INVALID_RETURN_URL',
      NextResponse.json(
        {
          error: 'Invalid returnUrl',
          ...(!parsed.data.generateToken && {
            registeredOriginFallback: { appName, origin },
          }),
        },
        { status: 400, headers: HANDOFF_NO_STORE }
      )
    );
  }

  if (
    !target ||
    (target.targetApp === 'worlds' &&
      (target.kind !== 'internal' ||
        (!target.verifyTokenPath &&
          new URL(target.canonicalReturnUrl).origin !==
            'https://worlds.tuturuuu.com')))
  ) {
    return fail(
      'INVALID_RETURN_URL',
      NextResponse.json({ error: 'Invalid returnUrl' }, { status: 400 })
    );
  }

  if (target.apexCallback && !mastermindApexCallbackAdmitted()) {
    return fail(
      'INVALID_RETURN_URL',
      NextResponse.json(
        { error: 'Invalid returnUrl' },
        { status: 403, headers: HANDOFF_NO_STORE }
      )
    );
  }

  const mastermind = target.targetApp === 'mastermind';
  const transaction =
    mastermind && parsed.data.generateToken
      ? verifyMastermindLoginTransaction(target.canonicalReturnUrl, undefined, {
          apex: mastermindApexCallbackAdmitted(),
        })
      : null;
  // A Mastermind return that carries a transaction must carry a valid one.
  // Until the signing Worker serves, one without it keeps the PKCE handoff.
  if (
    mastermind &&
    parsed.data.generateToken &&
    !transaction &&
    (mastermindSignInTransactionRequired() ||
      hasMastermindTransactionParam(target.canonicalReturnUrl))
  ) {
    return fail(
      'INVALID_CODE_CHALLENGE',
      NextResponse.json(
        {
          code: 'INVALID_CODE_CHALLENGE',
          error: 'Invalid sign-in transaction',
        },
        { status: 403, headers: HANDOFF_NO_STORE }
      )
    );
  }
  const pkceChallenge = transaction ?? parseCrossAppPkceChallenge(parsed.data);

  if (pkceChallenge === false) {
    return fail(
      'INVALID_CODE_CHALLENGE',
      NextResponse.json(
        { code: 'INVALID_CODE_CHALLENGE', error: 'Invalid code challenge' },
        { status: 400 }
      )
    );
  }

  const requestedMfaMaxAge = parseMfaMaxAge(parsed.data.mfaMaxAge);

  if (requestedMfaMaxAge === false) {
    return fail(
      'INVALID_MFA_MAX_AGE',
      NextResponse.json(
        { code: 'INVALID_MFA_MAX_AGE', error: 'Invalid mfaMaxAge' },
        { status: 400 }
      )
    );
  }

  if (!parsed.data.generateToken) {
    return NextResponse.json({
      appName: target.appName,
      targetApp: target.targetApp,
    });
  }

  const mfaMaxAge = transaction?.mfaMaxAge ?? requestedMfaMaxAge;
  if (
    transaction &&
    request.method !== 'POST' &&
    !isDocumentNavigation(request)
  ) {
    return NextResponse.json(
      { error: 'Forbidden' },
      {
        status: 403,
        headers: HANDOFF_NO_STORE,
      }
    );
  }

  const supabase = (await createClient(request)) as TypedSupabaseClient;
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (
    userError ||
    !user ||
    (target.targetApp === 'worlds' &&
      (await getSatelliteAppSessionUser('web'))?.id !== user.id)
  ) {
    return fail(
      'UNAUTHORIZED',
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    );
  }

  if (parsed.data.expectedUserId && parsed.data.expectedUserId !== user.id) {
    return fail(
      'ACCOUNT_CHANGED',
      NextResponse.json({ code: 'ACCOUNT_CHANGED' }, { status: 409 })
    );
  }

  if (!target.requiresToken) {
    return NextResponse.json({
      appName: target.appName,
      returnUrl: target.canonicalReturnUrl,
      targetApp: target.targetApp,
    });
  }

  // Only registry apps redeem through the verifier-aware exchange; internal
  // verifiers would refuse a challenge-bound token, so they never get one.
  // Worker-only targets bind their handoff to the browser that started the
  // sign-in as well: the Worker redeems it with that browser's verifier, so a
  // handoff URL copied from history or logs cannot mint a session elsewhere.
  const workerOnly = requiresWorkerRedeemProof(target.targetApp);
  const boundChallenge =
    target.kind === 'external' || workerOnly ? pkceChallenge : null;

  if ((target.requirePkce || workerOnly) && !boundChallenge) {
    return fail(
      'PKCE_REQUIRED',
      NextResponse.json(
        { code: 'PKCE_REQUIRED', error: 'An S256 code challenge is required' },
        { status: 400 }
      )
    );
  }

  const assurance = await checkRequiredAccountMfa(
    request,
    {
      createUserClient: async () => supabase,
      createAdminClient: async () =>
        (await createAdminClient({ noCookie: true })) as TypedSupabaseClient,
      nowSeconds: () => Math.floor(Date.now() / 1000),
    },
    { userId: user.id }
  );
  if (assurance.status !== 'allowed') {
    const code =
      assurance.status === 'required' ? 'MFA_REQUIRED' : 'AUTH_UNAVAILABLE';
    return fail(
      code,
      NextResponse.json(
        { code },
        { status: assurance.status === 'required' ? 403 : 503 }
      )
    );
  }
  const verifiedClaims = await supabase.auth.getClaims();
  const sessionClaims =
    verifiedClaims.data?.claims?.sub === user.id && !verifiedClaims.error
      ? verifiedClaims.data.claims
      : null;
  const proof =
    assurance.proof ??
    (sessionClaims ? mfaProofFromVerifiedClaims(sessionClaims) : null);
  // A first-party app that needs a recent second factor gets no token for an
  // older proof. The account policy above has already passed and is not
  // relaxed; the proof judged here is the one the token carries. Another
  // registered app cannot make the user verify again on demand, so its
  // request is minted as if it had not asked.
  if (
    mfaMaxAge !== undefined &&
    target.kind === 'internal' &&
    !isFreshMfaProof(proof, mfaMaxAge)
  ) {
    return fail(
      'MFA_REQUIRED',
      NextResponse.json({ code: 'MFA_REQUIRED' }, { status: 403 })
    );
  }
  if (transaction && request.method === 'POST') {
    // The sign-in page can check the selected account and MFA before navigating.
    // A fetch receives only the navigation target, never the handoff itself.
    const navigation = new URL(ROUTE, request.nextUrl.origin);
    navigation.searchParams.set('returnUrl', target.canonicalReturnUrl);
    navigation.searchParams.set('expectedUserId', user.id);
    if (mfaMaxAge !== undefined)
      navigation.searchParams.set('mfaMaxAge', String(mfaMaxAge));
    return NextResponse.json(
      {
        appName: target.appName,
        returnUrl: navigation.href,
        targetApp: target.targetApp,
      },
      { headers: HANDOFF_NO_STORE }
    );
  }
  if (transaction) {
    let claimed: boolean;
    try {
      claimed = await claimMastermindTransaction(transaction, {
        principal: user.id,
        sourceIp: extractIPFromRequest(request.headers),
      });
    } catch {
      return NextResponse.json(
        { code: 'AUTH_UNAVAILABLE' },
        { status: 503, headers: HANDOFF_NO_STORE }
      );
    }
    if (!claimed) {
      return NextResponse.json(
        { error: 'Sign-in transaction expired or already used' },
        { status: 409, headers: HANDOFF_NO_STORE }
      );
    }
  }

  const mfaTransfer = createMfaTransfer(
    user.id,
    target.targetApp,
    proof ?? assurance.approvalProof ?? null
  );
  // The handed-off session's own aal/amr, signed so exchange can trust it.
  const assuranceTransfer = createSessionAssuranceTransfer(
    user.id,
    target.targetApp,
    sessionAssuranceFromVerifiedClaims(sessionClaims)
  );
  // Only a cookie session vouches for a browser origin; a handoff minted for
  // a native bearer caller yields a consent-required app session.
  const aiConsentTransfer = aiConsentBrowserOriginTransferFor(
    request,
    user.id,
    target.targetApp
  );
  // A consent only counts when this browser confirmed this exact account.
  const confirmedInBrowser =
    parsed.data.expectedUserId === user.id &&
    !request.headers.has('authorization') &&
    request.headers.get('sec-fetch-site') === 'same-origin';
  const mintArgs = {
    p_expiry_seconds: 300,
    p_origin_app: 'web',
    p_session_data: {
      ...(aiConsentTransfer ? { aiConsentTransfer } : {}),
      ...(assuranceTransfer ? { assuranceTransfer } : {}),
      ...(boundChallenge && target.kind === 'external' && sessionClaims
        ? createExternalSessionTransfer(
            user.id,
            target.targetApp,
            sessionClaims.session_id,
            boundChallenge.codeChallenge,
            confirmedInBrowser && parsed.data.shareProfile === true,
            confirmedInBrowser &&
              parsed.data.liveClassConsent === true &&
              target.targetApp === UPSKII_APP_ID
          )
        : {}),
      email: user.email ?? null,
      ...(mfaTransfer ? { mfaTransfer } : {}),
    },
    p_target_app: target.targetApp,
    p_user_id: user.id,
  };
  const { data, error } = boundChallenge
    ? await supabase.rpc('generate_cross_app_token_pkce', {
        ...mintArgs,
        p_code_challenge: boundChallenge.codeChallenge,
        p_code_challenge_method: boundChallenge.codeChallengeMethod,
      })
    : await supabase.rpc('generate_cross_app_token', mintArgs);

  if (error || typeof data !== 'string' || !data) {
    return fail(
      'TOKEN_MINT_FAILED',
      NextResponse.json({ error: 'Failed to generate token' }, { status: 500 })
    );
  }

  // The apex return is exactly the signed callback, query included; it is
  // never rebuilt from the origin, which would drop `/mastermind`.
  const nextUrl =
    transaction?.endpoint === MASTERMIND_APEX_CALLBACK
      ? new URL(transaction.callback)
      : buildTokenReturnUrl(
          transaction
            ? { ...target, canonicalReturnUrl: transaction.callback }
            : target
        );
  nextUrl.searchParams.set('token', data);
  if (transaction) {
    // While the apex flag is on, every proof is bound to its exact callback
    // (v2). Until then the host keeps the v1 proof its Worker forwards.
    nextUrl.searchParams.set(
      MASTERMIND_HANDOFF_ISSUER_PARAM,
      createMastermindHandoffIssuerProof(
        data,
        mastermindApexCallbackFlag() ? transaction.endpoint : undefined
      )
    );
  }
  nextUrl.searchParams.set('originApp', 'web');
  nextUrl.searchParams.set('targetApp', target.targetApp);

  return NextResponse.json({
    appName: target.appName,
    returnUrl: nextUrl.toString(),
    targetApp: target.targetApp,
  });
}
