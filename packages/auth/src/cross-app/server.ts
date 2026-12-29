export { generateAssuredCrossAppToken } from './generate-server';

import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { getVerifiedAuthEmail } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { readAiConsentBrowserOriginTransfer } from '@tuturuuu/utils/ai-consent-session';
import type { AppName } from '@tuturuuu/utils/internal-domains';
import { isRequiredMfaProofAllowed } from '@tuturuuu/utils/required-mfa-app-session';
import {
  isMfaSessionProof,
  type MfaSessionProof,
  mfaProofTime,
} from '@tuturuuu/utils/required-mfa-policy';
import { readMfaTransfer } from '@tuturuuu/utils/required-mfa-transfer';
import { type NextRequest, NextResponse } from 'next/server';
import {
  createAppSessionTokenPair,
  getAppSessionRefreshTokenFromRequest,
  getWebAppSessionRefreshTokenFromRequest,
  setAppSessionCookie,
  setAppSessionRefreshCookie,
  setWebAppSessionCookie,
  setWebAppSessionRefreshCookie,
} from '../app-session';
import type { ResolvedInternalAppSessionPolicy } from '../app-session-policy';
import {
  CLI_APP_TARGET_APP,
  createCliAppSession,
  createCliSessionResponseBody,
} from '../cli-session';
import { isCrossSiteSessionRequest } from './cross-site-request';

type CrossAppTokenRow = {
  session_data?: {
    aiConsentTransfer?: string;
    email?: string;
    mfaTransfer?: string;
  } | null;
  user_id?: string | null;
};

type CrossAppTokenValidation = {
  /**
   * The handoff carried no valid browser origin transfer, so the sessions
   * minted from it need Mira AI data consent.
   */
  aiConsentRequired?: boolean;
  mfa?: MfaSessionProof | null;
  appSessionExpiresAt?: string | null;
  appSessionRefreshEarlySeconds?: number | null;
  appSessionRefreshExpiresAt?: string | null;
  appSessionRefreshToken?: string | null;
  appSessionToken?: string | null;
  internalAppSessionPolicy?: ResolvedInternalAppSessionPolicy | null;
  sessionData: CrossAppTokenRow['session_data'];
  userId: string;
};

type RefreshValidation =
  | { kind: 'verified'; validation: CrossAppTokenValidation }
  | { kind: 'invalid' }
  | { kind: 'unavailable' }
  | { kind: 'mfa-required' };

type CrossAppSessionKind = 'app-session' | 'cli-app-session';

type CliSessionPolicy = {
  cliAccessTtlSeconds: number;
  cliRefreshTtlSeconds: number;
};

type CreatePostOptions = {
  appSessionScopes?: string[];
  /**
   * Registers the CLI session a browser login creates and returns its id.
   * When it fails the session is issued unregistered, as before
   * registration existed, and is registered on its first refresh.
   */
  registerCliSession?: (input: {
    refreshTtlSeconds?: number;
    request: Request;
    userId: string;
  }) => Promise<string>;
  resolveCliSessionPolicy?: () => Promise<CliSessionPolicy> | CliSessionPolicy;
  sessionKind?: CrossAppSessionKind;
  verificationBaseUrl?: string;
  /**
   * Treats a redirect from the central verifier as a refusal. A followed 307 or
   * 308 repeats the one-time token or refresh token at the new address.
   */
  refuseVerifierRedirects?: boolean;
};

function jsonNoStore(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

function getFirstRow(data: unknown): CrossAppTokenRow | null {
  const firstRow = Array.isArray(data) ? data[0] : data;

  if (!firstRow || typeof firstRow !== 'object') {
    return null;
  }

  return firstRow as CrossAppTokenRow;
}

/**
 * Redeems a one-time handoff. With `codeVerifier`, a challenge-bound token
 * redeems through the service-role PKCE validator; without one, the
 * anonymous validator refuses every challenge-bound token.
 */
export async function validateCrossAppTokenWithClient({
  supabase,
  targetApp,
  token,
  codeVerifier,
}: {
  supabase: TypedSupabaseClient;
  targetApp: AppName;
  token: string;
  codeVerifier?: string;
}): Promise<CrossAppTokenValidation | null> {
  const { data, error } = codeVerifier
    ? await (
        await createAdminClient({ noCookie: true })
      ).rpc('validate_cross_app_token_with_session_pkce', {
        p_code_verifier: codeVerifier,
        p_target_app: targetApp,
        p_token: token,
      })
    : await supabase.rpc('validate_cross_app_token_with_session', {
        p_token: token,
        p_target_app: targetApp,
      });

  if (error || !data) {
    return null;
  }

  const firstRow = getFirstRow(data);
  const userId = firstRow?.user_id;

  if (!userId) {
    return null;
  }

  const admin = await createAdminClient({ noCookie: true });
  const email = await getVerifiedAuthEmail(admin, userId);
  const mfa = readMfaTransfer(
    firstRow.session_data?.mfaTransfer,
    userId,
    targetApp
  );
  if (!(await isRequiredMfaProofAllowed(userId, mfa))) return null;
  const {
    aiConsentTransfer,
    ...sessionData
  }: NonNullable<CrossAppTokenRow['session_data']> =
    firstRow.session_data ?? {};
  return {
    aiConsentRequired: !readAiConsentBrowserOriginTransfer(
      aiConsentTransfer,
      userId,
      targetApp
    ),
    mfa,
    sessionData: { ...sessionData, email: email ?? undefined },
    userId,
  };
}

async function validateCrossAppTokenWithCentralVerifier({
  baseUrl,
  refuseRedirects,
  targetApp,
  token,
}: {
  baseUrl: string;
  refuseRedirects?: boolean;
  targetApp: AppName;
  token: string;
}): Promise<CrossAppTokenValidation | null> {
  const verificationUrl = new URL(
    '/api/v1/auth/cross-app-token/verify',
    baseUrl
  );
  const response = await fetch(verificationUrl, {
    body: JSON.stringify({ targetApp, token }),
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Tuturuuu-Cross-App/1.0',
    },
    method: 'POST',
    ...(refuseRedirects && { redirect: 'manual' as const }),
  });

  if (!response.ok) {
    return null;
  }

  const body = (await response.json().catch(() => null)) as {
    aiConsentRequired?: unknown;
    mfa?: unknown;
    appSessionExpiresAt?: unknown;
    appSessionRefreshEarlySeconds?: unknown;
    appSessionRefreshExpiresAt?: unknown;
    appSessionRefreshToken?: unknown;
    appSessionToken?: unknown;
    internalAppSessionPolicy?: unknown;
    sessionData?: CrossAppTokenRow['session_data'];
    userId?: unknown;
  } | null;

  if (typeof body?.userId !== 'string') {
    return null;
  }

  return {
    aiConsentRequired: body.aiConsentRequired === true,
    mfa: isMfaSessionProof(body.mfa) ? body.mfa : null,
    appSessionExpiresAt:
      typeof body.appSessionExpiresAt === 'string'
        ? body.appSessionExpiresAt
        : null,
    appSessionRefreshEarlySeconds:
      typeof body.appSessionRefreshEarlySeconds === 'number'
        ? body.appSessionRefreshEarlySeconds
        : null,
    appSessionRefreshExpiresAt:
      typeof body.appSessionRefreshExpiresAt === 'string'
        ? body.appSessionRefreshExpiresAt
        : null,
    appSessionRefreshToken:
      typeof body.appSessionRefreshToken === 'string'
        ? body.appSessionRefreshToken
        : null,
    appSessionToken:
      typeof body.appSessionToken === 'string' ? body.appSessionToken : null,
    internalAppSessionPolicy: isInternalAppSessionPolicy(
      body.internalAppSessionPolicy
    )
      ? body.internalAppSessionPolicy
      : null,
    sessionData: body.sessionData ?? null,
    userId: body.userId,
  };
}

async function refreshAppSessionWithCentralVerifier({
  baseUrl,
  refreshToken,
  refuseRedirects,
  targetApp,
}: {
  baseUrl: string;
  refuseRedirects?: boolean;
  refreshToken?: string | null;
  targetApp: AppName;
}): Promise<RefreshValidation> {
  const refreshUrl = new URL('/api/v1/auth/cross-app-session/refresh', baseUrl);
  const response = await fetch(refreshUrl, {
    body: JSON.stringify({ refreshToken, targetApp }),
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Tuturuuu-Cross-App/1.0',
    },
    method: 'POST',
    ...(refuseRedirects && { redirect: 'manual' as const }),
  });

  if (response.status === 503) return { kind: 'unavailable' };
  if (response.status === 403) return { kind: 'mfa-required' };
  if (!response.ok) return { kind: 'invalid' };

  const body = (await response.json().catch(() => null)) as {
    aiConsentRequired?: unknown;
    mfa?: unknown;
    appSessionExpiresAt?: unknown;
    appSessionRefreshEarlySeconds?: unknown;
    appSessionRefreshExpiresAt?: unknown;
    appSessionRefreshToken?: unknown;
    appSessionToken?: unknown;
    internalAppSessionPolicy?: unknown;
    sessionData?: CrossAppTokenRow['session_data'];
    userId?: unknown;
  } | null;

  if (typeof body?.userId !== 'string') {
    return { kind: 'invalid' };
  }

  return {
    kind: 'verified',
    validation: {
      aiConsentRequired: body.aiConsentRequired === true,
      mfa: isMfaSessionProof(body.mfa) ? body.mfa : null,
      appSessionExpiresAt:
        typeof body.appSessionExpiresAt === 'string'
          ? body.appSessionExpiresAt
          : null,
      appSessionRefreshEarlySeconds:
        typeof body.appSessionRefreshEarlySeconds === 'number'
          ? body.appSessionRefreshEarlySeconds
          : null,
      appSessionRefreshExpiresAt:
        typeof body.appSessionRefreshExpiresAt === 'string'
          ? body.appSessionRefreshExpiresAt
          : null,
      appSessionRefreshToken:
        typeof body.appSessionRefreshToken === 'string'
          ? body.appSessionRefreshToken
          : null,
      appSessionToken:
        typeof body.appSessionToken === 'string' ? body.appSessionToken : null,
      internalAppSessionPolicy: isInternalAppSessionPolicy(
        body.internalAppSessionPolicy
      )
        ? body.internalAppSessionPolicy
        : null,
      sessionData: body.sessionData ?? null,
      userId: body.userId,
    },
  };
}

function isInternalAppSessionPolicy(
  value: unknown
): value is ResolvedInternalAppSessionPolicy {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const policy = value as Partial<ResolvedInternalAppSessionPolicy>;

  return (
    typeof policy.internalAppAccessTtlSeconds === 'number' &&
    typeof policy.internalAppRefreshEarlySeconds === 'number' &&
    typeof policy.internalAppRefreshTtlSeconds === 'number'
  );
}

function createAppSessionResponse(
  validation: CrossAppTokenValidation,
  appName: AppName,
  options: CreatePostOptions
) {
  const localAppSession = createAppSessionTokenPair(
    {
      aiConsentRequired: validation.aiConsentRequired === true,
      email: validation.sessionData?.email ?? null,
      mfa: validation.mfa ?? undefined,
      originApp: 'web',
      scopes: options.appSessionScopes,
      targetApp: appName,
      userId: validation.userId,
    },
    {
      policy: validation.internalAppSessionPolicy ?? undefined,
    }
  );
  const webAppSessionExpiresAt = validation.appSessionExpiresAt
    ? new Date(validation.appSessionExpiresAt)
    : null;
  const webAppSessionRefreshExpiresAt = validation.appSessionRefreshExpiresAt
    ? new Date(validation.appSessionRefreshExpiresAt)
    : null;
  const hasValidWebAppSessionExpiry =
    webAppSessionExpiresAt && !Number.isNaN(webAppSessionExpiresAt.getTime());
  const hasValidWebAppSessionRefreshExpiry =
    webAppSessionRefreshExpiresAt &&
    !Number.isNaN(webAppSessionRefreshExpiresAt.getTime());
  const localAppSessionExpiresAt = new Date(
    localAppSession.access.claims.exp * 1000
  );
  const localAppSessionRefreshExpiresAt = new Date(
    localAppSession.refresh.claims.exp * 1000
  );

  const response = NextResponse.json({
    appSessionCreated: true,
    appSessionRefreshEarlySeconds:
      validation.appSessionRefreshEarlySeconds ??
      localAppSession.refreshEarlySeconds,
    userId: validation.userId,
    valid: true,
  });
  response.headers.set('Cache-Control', 'no-store');

  setAppSessionCookie(response, localAppSession.access.token, {
    expires: localAppSessionExpiresAt,
  });
  setAppSessionRefreshCookie(response, localAppSession.refresh.token, {
    expires: localAppSessionRefreshExpiresAt,
  });

  if (validation.appSessionToken && hasValidWebAppSessionExpiry) {
    setWebAppSessionCookie(response, validation.appSessionToken, {
      expires: webAppSessionExpiresAt,
    });
  }

  if (validation.appSessionRefreshToken && hasValidWebAppSessionRefreshExpiry) {
    setWebAppSessionRefreshCookie(response, validation.appSessionRefreshToken, {
      expires: webAppSessionRefreshExpiresAt,
    });
  }

  return response;
}

async function createCliAppSessionResponse(
  request: Request,
  validation: CrossAppTokenValidation,
  options: CreatePostOptions
) {
  if (
    validation.mfa &&
    Math.floor(Date.now() / 1000) - mfaProofTime(validation.mfa) > 600
  ) {
    return jsonNoStore(
      { code: 'MFA_STALE', error: 'Run ttr login --fresh-mfa.' },
      { status: 403 }
    );
  }
  const policy = await options.resolveCliSessionPolicy?.();
  const cliSessionId = await options
    .registerCliSession?.({
      refreshTtlSeconds: policy?.cliRefreshTtlSeconds,
      request,
      userId: validation.userId,
    })
    .catch(() => {
      console.error('CLI session registration failed; issuing unregistered');
      return undefined;
    });
  const cliSession = createCliAppSession({
    accessExpiresInSeconds: policy?.cliAccessTtlSeconds,
    aiConsentRequired: validation.aiConsentRequired === true,
    cliSessionId,
    email: validation.sessionData?.email ?? null,
    mfa: validation.mfa ?? undefined,
    refreshExpiresInSeconds: policy?.cliRefreshTtlSeconds,
    userId: validation.userId,
  });

  return jsonNoStore({
    ...createCliSessionResponseBody(cliSession),
    email: validation.sessionData?.email ?? null,
    userId: validation.userId,
  });
}

function crossSiteRefusal() {
  return jsonNoStore(
    { code: 'CSRF_REJECTED', error: 'Cross-origin request rejected' },
    { status: 403 }
  );
}

export function createRefreshPOST(
  appName: AppName,
  options: CreatePostOptions = {}
) {
  return async function POST(request: NextRequest) {
    if (!options.verificationBaseUrl) {
      return jsonNoStore(
        { error: 'Central verification URL is not configured' },
        { status: 500 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      refreshToken?: unknown;
    } | null;
    const refreshToken =
      typeof body?.refreshToken === 'string'
        ? body.refreshToken
        : (getWebAppSessionRefreshTokenFromRequest(request) ??
          getAppSessionRefreshTokenFromRequest(request));

    // A refresh from this browser's own cookies cannot change who is signed in.
    if (
      typeof body?.refreshToken === 'string' &&
      isCrossSiteSessionRequest(request.headers)
    ) {
      return crossSiteRefusal();
    }

    if (!refreshToken) {
      return jsonNoStore(
        { error: 'Missing app session refresh credentials' },
        { status: 401 }
      );
    }

    const result = await refreshAppSessionWithCentralVerifier({
      baseUrl: options.verificationBaseUrl,
      refreshToken,
      refuseRedirects: options.refuseVerifierRedirects,
      targetApp: appName,
    });

    switch (result.kind) {
      case 'verified':
        return createAppSessionResponse(result.validation, appName, options);
      case 'invalid':
        return jsonNoStore(
          { error: 'Invalid or expired app session refresh credentials' },
          { status: 401 }
        );
      case 'unavailable':
        return jsonNoStore(
          {
            code: 'APP_SESSION_REFRESH_UNAVAILABLE',
            error: 'App session refresh temporarily unavailable',
          },
          { status: 503 }
        );
      case 'mfa-required':
        return jsonNoStore(
          { code: 'MFA_REQUIRED', error: 'MFA verification required' },
          { status: 403 }
        );
      default: {
        const exhaustive: never = result;
        return exhaustive;
      }
    }
  };
}

/**
 * Creates a POST handler for cross-app token verification.
 *
 * Registered internal apps receive a Tuturuuu-managed app-session JWT cookie.
 * The CLI receives explicit Tuturuuu-managed access and refresh JWTs by opting
 * into `sessionKind: 'cli-app-session'`.
 *
 * @param appName The name of the target app (e.g., 'nova', 'rewise', 'platform')
 */
export function createPOST(appName: AppName, options: CreatePostOptions = {}) {
  return async function POST(request: NextRequest) {
    // The CLI exchange returns its tokens in the body and sets no cookie.
    if (
      options.sessionKind !== 'cli-app-session' &&
      isCrossSiteSessionRequest(request.headers)
    ) {
      return crossSiteRefusal();
    }

    try {
      const body = (await request.json()) as {
        token?: unknown;
        codeVerifier?: unknown;
      };
      const token = typeof body.token === 'string' ? body.token : null;

      if (!token) {
        return jsonNoStore(
          { error: 'Missing required parameter: token' },
          { status: 400 }
        );
      }

      const codeVerifier =
        options.sessionKind === 'cli-app-session'
          ? body.codeVerifier
          : undefined;
      if (
        codeVerifier !== undefined &&
        (typeof codeVerifier !== 'string' ||
          !/^[A-Za-z0-9_-]{43}$/u.test(codeVerifier))
      ) {
        return jsonNoStore({ error: 'Invalid code verifier' }, { status: 400 });
      }

      const validation = options.verificationBaseUrl
        ? await validateCrossAppTokenWithCentralVerifier({
            baseUrl: options.verificationBaseUrl,
            refuseRedirects: options.refuseVerifierRedirects,
            targetApp: appName,
            token,
          })
        : await validateCrossAppTokenWithClient({
            supabase: (await createClient()) as TypedSupabaseClient,
            codeVerifier,
            targetApp: appName,
            token,
          });

      if (!validation) {
        return jsonNoStore(
          { error: 'Invalid or expired token' },
          { status: 401 }
        );
      }

      if (options.sessionKind === 'cli-app-session') {
        if (appName !== CLI_APP_TARGET_APP) {
          return jsonNoStore(
            { error: 'Invalid CLI token target app' },
            { status: 500 }
          );
        }

        return createCliAppSessionResponse(request, validation, options);
      }

      return createAppSessionResponse(validation, appName, options);
    } catch {
      return jsonNoStore({ error: 'Internal server error' }, { status: 500 });
    }
  };
}
