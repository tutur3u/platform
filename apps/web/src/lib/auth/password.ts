import {
  isTurnstileError,
  resolveTurnstileToken,
} from '@tuturuuu/cloudflare/turnstile/server';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import {
  checkPasswordLoginLimit,
  classifyPotentialSpamUserAgent,
  clearPasswordLoginFailures,
  extractIPFromHeaders,
  extractUserAgentFromHeaders,
  logAbuseEvent,
  recordPasswordLoginFailure,
} from '@tuturuuu/utils/abuse-protection';
import {
  MAX_CODE_LENGTH,
  MAX_EMAIL_LENGTH,
  MAX_LONG_TEXT_LENGTH,
} from '@tuturuuu/utils/constants';
import { validateEmail } from '@tuturuuu/utils/email/server';
import { z } from 'zod';
import {
  isBrowserRequest,
  refuseMobileSessionForBrowser,
} from '@/lib/auth/browser-request';
import { shouldBypassSupabaseAuthCaptchaForDev } from '@/lib/auth/local-e2e';
import { OTP_SPAM_BLOCK_ERROR } from '@/lib/auth/otp';
import { prepareNormalAuthRecoveryOverrideUse } from '@/lib/auth/recovery';
import { issueCredentialAfterMobileLogin } from './mastermind-mobile-provenance';

export const PASSWORD_LOGIN_GENERIC_ERROR = 'Invalid login credentials';

export type PasswordLoginClient = 'mobile' | 'tulearn' | 'web';

export const PasswordLoginRequestSchema = z.object({
  captchaToken: z.string().max(MAX_LONG_TEXT_LENGTH).optional(),
  client: z.enum(['web', 'mobile', 'tulearn']),
  deviceId: z.string().max(MAX_LONG_TEXT_LENGTH).optional(),
  email: z.string().email().max(MAX_EMAIL_LENGTH),
  locale: z.string().max(MAX_CODE_LENGTH).optional(),
  password: z.string().max(MAX_LONG_TEXT_LENGTH).min(6),
});

type HeadersLike =
  | Headers
  | Map<string, string>
  | Record<string, string | null>;

interface PasswordLoginContext {
  client: PasswordLoginClient;
  endpoint: string;
  headers: HeadersLike;
  request?: Pick<Request, 'headers'>;
}

interface PasswordLoginFailureResult {
  body: Record<string, unknown>;
  status: number;
}

interface PasswordLoginSuccessResult {
  body: Record<string, unknown>;
  status: 200;
}

interface AllowedUserAgentResult {
  failure?: never;
  ipAddress: string;
  userAgent: string | null;
}

interface BlockedUserAgentResult {
  failure: PasswordLoginFailureResult;
  ipAddress?: never;
  userAgent?: never;
}

function buildPasswordLoginMetadata(options: {
  client: PasswordLoginClient;
  deviceId?: string;
  locale: string;
}) {
  const metadata: Record<string, string> = {
    auth_client: options.client,
    locale: options.locale,
    origin: options.client === 'tulearn' ? 'TULEARN' : 'TUTURUUU',
  };

  if (options.deviceId) {
    metadata.device_id = options.deviceId;
  }

  return metadata;
}

function isSupabaseCaptchaAuthError(error: { message?: string } | null) {
  return /captcha|captcha_token|turnstile/iu.test(error?.message ?? '');
}

async function rejectSuspiciousUserAgent(
  context: PasswordLoginContext
): Promise<AllowedUserAgentResult | BlockedUserAgentResult> {
  const ipAddress = extractIPFromHeaders(context.headers);
  const userAgent = extractUserAgentFromHeaders(context.headers);
  const classification = classifyPotentialSpamUserAgent(userAgent, {
    allowNativeAppUserAgents: context.client === 'mobile',
  });

  if (classification.riskLevel !== 'block') {
    return { ipAddress, userAgent };
  }

  await logAbuseEvent(ipAddress, 'api_abuse', {
    endpoint: context.endpoint,
    success: false,
    userAgent: userAgent || undefined,
    metadata: {
      client: context.client,
      stage: 'user_agent_block',
      uaMatchedPattern: classification.matchedPattern,
      uaReason: classification.reason,
      uaRiskLevel: classification.riskLevel,
    },
  });

  return {
    failure: {
      body: { error: OTP_SPAM_BLOCK_ERROR },
      status: 403,
    },
  };
}

export async function passwordLogin(
  input: z.infer<typeof PasswordLoginRequestSchema>,
  context: PasswordLoginContext
): Promise<PasswordLoginFailureResult | PasswordLoginSuccessResult> {
  if (input.client === 'mobile' && isBrowserRequest(context.headers)) {
    return refuseMobileSessionForBrowser(context.endpoint);
  }

  const suspiciousAgentCheck = await rejectSuspiciousUserAgent(context);
  if (suspiciousAgentCheck.failure) {
    return suspiciousAgentCheck.failure;
  }

  const ipAbuseCheck = await checkPasswordLoginLimit(
    suspiciousAgentCheck.ipAddress,
    {
      route: context.endpoint,
      source: 'password-login',
    }
  );
  if (!ipAbuseCheck.allowed) {
    return {
      body: {
        error:
          ipAbuseCheck.reason ||
          'Too many failed attempts. Please try again later.',
        retryAfter: ipAbuseCheck.retryAfter,
      },
      status: 429,
    };
  }

  let validatedEmail: string;
  try {
    validatedEmail = await validateEmail(input.email);
  } catch (error) {
    return {
      body: {
        error: error instanceof Error ? error.message : 'Invalid email address',
      },
      status: 400,
    };
  }

  // The security check comes before anything that depends on the email.
  const turnstile = resolveTurnstileToken({
    devMode: shouldBypassSupabaseAuthCaptchaForDev(),
    token: input.captchaToken,
    requireConfiguration: true,
  });

  const recoveryOverride = await prepareNormalAuthRecoveryOverrideUse({
    email: validatedEmail,
    metadata: {
      client: input.client,
      stage: 'password_login',
    },
  });

  const abuseCheck = recoveryOverride
    ? ipAbuseCheck
    : await checkPasswordLoginLimit(
        suspiciousAgentCheck.ipAddress,
        validatedEmail,
        {
          route: context.endpoint,
          source: 'password-login',
        }
      );
  if (!abuseCheck.allowed) {
    return {
      body: {
        error:
          abuseCheck.reason ||
          'Too many failed attempts. Please try again later.',
        retryAfter: abuseCheck.retryAfter,
      },
      status: 429,
    };
  }

  const sbAdmin = await createAdminClient();
  const supabase = await createClient(context.request);

  const { data, error } = await supabase.auth.signInWithPassword({
    email: validatedEmail,
    password: input.password,
    options: {
      ...turnstile.captchaOptions,
    },
  });

  if (error) {
    if (isSupabaseCaptchaAuthError(error)) {
      return {
        body: { error: error.message },
        status: 400,
      };
    }

    await recordPasswordLoginFailure(
      suspiciousAgentCheck.ipAddress,
      recoveryOverride ? undefined : validatedEmail
    );
    return {
      body: {
        error: PASSWORD_LOGIN_GENERIC_ERROR,
        remainingAttempts: abuseCheck.remainingAttempts
          ? abuseCheck.remainingAttempts - 1
          : undefined,
      },
      status: 401,
    };
  }

  await clearPasswordLoginFailures(
    suspiciousAgentCheck.ipAddress,
    validatedEmail
  );

  const session =
    data.session ||
    (input.client !== 'mobile'
      ? (await supabase.auth.getSession()).data.session
      : null);

  if (!data.user || !session) {
    return {
      body: { error: 'Session not found' },
      status: 500,
    };
  }

  const { error: updateError } = await sbAdmin.auth.admin.updateUserById(
    data.user.id,
    {
      user_metadata: buildPasswordLoginMetadata({
        client: input.client,
        deviceId: input.deviceId,
        locale: input.locale || 'en',
      }),
    }
  );

  if (updateError) {
    return {
      body: { error: updateError.message },
      status: 500,
    };
  }

  if (input.client === 'mobile') {
    return {
      body: {
        mobile_client: await issueCredentialAfterMobileLogin(
          session,
          data.user
        ),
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

  return {
    body: { success: true },
    status: 200,
  };
}

export function toPasswordLoginErrorResult(error: unknown) {
  if (isTurnstileError(error)) {
    return {
      body: { error: error.message },
      status: 400,
    } satisfies PasswordLoginFailureResult;
  }

  return {
    body: { error: 'Failed to login' },
    status: 500,
  } satisfies PasswordLoginFailureResult;
}
