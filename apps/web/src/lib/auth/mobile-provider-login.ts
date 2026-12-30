import {
  createAdminClient,
  createDetachedClient,
} from '@tuturuuu/supabase/next/server';
import {
  checkPasswordLoginLimit,
  classifyPotentialSpamUserAgent,
  extractIPFromHeaders,
  extractUserAgentFromHeaders,
  logAbuseEvent,
  recordPasswordLoginFailure,
} from '@tuturuuu/utils/abuse-protection';
import {
  MAX_CODE_LENGTH,
  MAX_FULL_NAME_LENGTH,
  MAX_LONG_TEXT_LENGTH,
} from '@tuturuuu/utils/constants';
import { z } from 'zod';
import { getMobileProviderLoginEnabled } from '@/lib/mobile-version-policy';
import {
  isBrowserRequest,
  refuseMobileSessionForBrowser,
} from './browser-request';
import { issueMobileClientCredentialForSession } from './mobile-client-credential';
import { checkProviderIdToken } from './provider-id-token';

export const MOBILE_PROVIDER_LOGIN_ENDPOINT =
  '/api/v1/auth/mobile/provider-login';

const MAX_TOKEN_LENGTH = 8192;

const RequestSchema = z.object({
  accessToken: z.string().min(1).max(MAX_TOKEN_LENGTH).optional(),
  deviceId: z.string().max(MAX_LONG_TEXT_LENGTH).optional(),
  fullName: z.string().trim().max(MAX_FULL_NAME_LENGTH).optional(),
  idToken: z.string().min(1).max(MAX_TOKEN_LENGTH),
  locale: z.string().max(MAX_CODE_LENGTH).optional(),
  nonce: z.string().regex(/^[\w-]{32,128}$/u),
  provider: z.enum(['google', 'apple']),
});

const ERRORS = {
  ACCESS_TOKEN_REQUIRED: [400, 'The Google access token is required'],
  INVALID_REQUEST: [400, 'Invalid request body'],
  PROVIDER_LOGIN_DISABLED: [403, 'This sign-in method is not available'],
  PROVIDER_LOGIN_FAILED: [500, 'Failed to login'],
  PROVIDER_LOGIN_UNAVAILABLE: [503, 'Sign-in is temporarily unavailable'],
  PROVIDER_TOKEN_REJECTED: [401, 'The sign-in could not be verified'],
  RATE_LIMITED: [429, 'Too many failed attempts. Please try again later.'],
  REQUEST_BLOCKED: [403, 'Unable to continue right now.'],
} as const;

export function providerLoginError(
  code: keyof typeof ERRORS,
  details: Record<string, unknown> = {}
): { body: Record<string, unknown>; status: number } {
  const [status, error] = ERRORS[code];
  return { body: { ...details, code, error }, status };
}

function isUnavailable(error: { status?: number }) {
  return !error.status || error.status === 429 || error.status >= 500;
}

/** Signs a native app in with an ID token Google or Apple issued to it. */
export async function mobileProviderLogin(
  request: Pick<Request, 'headers' | 'json'>
) {
  if (isBrowserRequest(request.headers)) {
    return refuseMobileSessionForBrowser(MOBILE_PROVIDER_LOGIN_ENDPOINT);
  }

  const parsed = RequestSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) return providerLoginError('INVALID_REQUEST');
  const input = parsed.data;

  const ipAddress = extractIPFromHeaders(request.headers);
  const userAgent = extractUserAgentFromHeaders(request.headers);
  const classification = classifyPotentialSpamUserAgent(userAgent, {
    allowNativeAppUserAgents: true,
  });
  if (classification.riskLevel === 'block') {
    await logAbuseEvent(ipAddress, 'api_abuse', {
      endpoint: MOBILE_PROVIDER_LOGIN_ENDPOINT,
      metadata: {
        client: 'mobile',
        stage: 'user_agent_block',
        uaMatchedPattern: classification.matchedPattern,
        uaReason: classification.reason,
        uaRiskLevel: classification.riskLevel,
      },
      success: false,
      userAgent: userAgent || undefined,
    });
    return providerLoginError('REQUEST_BLOCKED');
  }

  // Failures share the password counter, so an address gets one allowance.
  const limit = await checkPasswordLoginLimit(ipAddress, {
    route: MOBILE_PROVIDER_LOGIN_ENDPOINT,
    source: 'provider-login',
  });
  if (!limit.allowed) {
    return providerLoginError('RATE_LIMITED', { retryAfter: limit.retryAfter });
  }

  if (!(await getMobileProviderLoginEnabled())) {
    return providerLoginError('PROVIDER_LOGIN_DISABLED');
  }

  const check = checkProviderIdToken(input);
  if (check === 'access-token-required') {
    return providerLoginError('ACCESS_TOKEN_REQUIRED');
  }
  if (check === 'rejected') {
    await recordPasswordLoginFailure(ipAddress);
    return providerLoginError('PROVIDER_TOKEN_REJECTED');
  }

  // A detached client neither reads nor writes the session cookies of the
  // request: the session goes to the app in the answer only.
  const { data, error } = await createDetachedClient({
    userAgent,
  }).auth.signInWithIdToken({
    access_token: input.accessToken,
    nonce: input.nonce,
    provider: input.provider,
    token: input.idToken,
  });

  if (error) {
    console.warn('Mobile provider login refused', {
      code: error.code,
      provider: input.provider,
      status: error.status,
    });
    if (isUnavailable(error)) {
      return providerLoginError('PROVIDER_LOGIN_UNAVAILABLE');
    }
    await recordPasswordLoginFailure(ipAddress);
    return providerLoginError('PROVIDER_TOKEN_REJECTED');
  }

  const { session, user } = data;
  if (!session || !user) throw new Error('Session not found');

  // Apple sends the name with the first sign-in only and outside the token,
  // so it is unverified and never replaces a name the account already has.
  const fullName =
    input.provider === 'apple' && !user.user_metadata?.full_name
      ? input.fullName
      : undefined;
  const admin = await createAdminClient({ noCookie: true });
  const { error: updateError } = await admin.auth.admin.updateUserById(
    user.id,
    {
      user_metadata: {
        auth_client: 'mobile',
        locale: input.locale || 'en',
        origin: 'TUTURUUU',
        ...(input.deviceId && { device_id: input.deviceId }),
        ...(fullName && { full_name: fullName }),
      },
    }
  );
  // The sign-in is valid without these details.
  if (updateError) {
    console.warn('Mobile provider login could not store sign-in details', {
      code: updateError.code,
      status: updateError.status,
    });
  }

  return {
    body: {
      mobile_client: issueMobileClientCredentialForSession(session, user),
      session: {
        access_token: session.access_token,
        expires_at: session.expires_at,
        expires_in: session.expires_in,
        refresh_token: session.refresh_token,
        token_type: session.token_type,
      },
      success: true,
    },
    status: 200,
  };
}
