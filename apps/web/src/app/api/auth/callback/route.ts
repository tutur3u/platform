import { resolveWorldsApexTarget } from '@/lib/auth/worlds-return';
import { trackWebIdentity } from '@/lib/auth/web-identity';
import {
  readGoogleLoginFlow,
  recordGoogleLogin,
} from '@/lib/auth/external-google-login';
import { normalizeAuthRedirectPath } from '@tuturuuu/auth/proxy';
import { createClient } from '@tuturuuu/supabase/next/server';
import { MAX_NAME_LENGTH, MAX_URL_LENGTH } from '@tuturuuu/utils/constants';
import { getAppDomainByUrl } from '@tuturuuu/utils/internal-domains';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveAuthRedirectOrigin } from '@/app/[locale]/(auth)/login/auth-redirect-origin';
import { getExternalAppByReturnUrl } from '@/lib/app-coordination/external-apps';
import { isAzureSessionTenantAllowed } from '@/lib/auth/azure-tenant';
import {
  createAuthDiagnosticCode,
  getReturnUrlKind,
  logAuthDiagnostic,
} from '@/lib/auth/diagnostics';
import { normalizeManagedTuturuuuReturnUrl } from '@/lib/auth/managed-tuturuuu-return-url';
import { copyCrossAppPkceParams } from '@/lib/auth/oauth-callback-url';

const queryParamsSchema = z.object({
  code: z.string().max(MAX_NAME_LENGTH).nullable(),
  returnUrl: z.string().max(MAX_URL_LENGTH).nullable(),
  nextUrl: z.string().max(MAX_URL_LENGTH).nullable(),
  multiAccount: z
    .string()
    .nullable()
    .transform((val) => val === 'true')
    .pipe(z.boolean())
    .optional()
    .default(false),
});

function replaceLegacyOnboardingDestination(url: URL) {
  const segments = url.pathname.split('/').filter(Boolean);
  const onboardingIndex = segments[0] === 'onboarding' ? 0 : 1;
  if (segments[onboardingIndex] !== 'onboarding') return url;

  if (onboardingIndex === 0) {
    url.pathname = '/personal';
  } else if (segments.length === 2) {
    url.pathname = `/${segments[0]}/personal`;
  }
  return url;
}

// URLSearchParams already decoded the query value once. Only a legacy
// fully-encoded outer URL (encoded scheme or leading slash) is decoded again;
// decoding any other value would corrupt escaped characters in nested queries.
const LEGACY_ENCODED_RETURN_URL = /^(?:https?%3A%2F%2F|%2F)/i;

function resolveParsedReturnUrl(parsedUrl: string): string {
  return LEGACY_ENCODED_RETURN_URL.test(parsedUrl)
    ? decodeURIComponent(parsedUrl)
    : parsedUrl;
}

const UNSAFE_NEXT_URL_PATTERN =
  /^\/{2,}|\\|^[a-zA-Z][a-zA-Z0-9+.-]*:|[\u0000-\u001F\u007F]/;

function decodeNextUrlForCheck(value: string): string | null {
  let current = value;
  for (let i = 0; i < 3; i += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (UNSAFE_NEXT_URL_PATTERN.test(decoded)) {
      return null;
    }
    if (decoded === current) {
      return current;
    }
    current = decoded;
  }
  return UNSAFE_NEXT_URL_PATTERN.test(current) ? null : current;
}

function resolveSafeNextPath(
  rawNextUrl: string | null,
  redirectOrigin: string
): string {
  if (!rawNextUrl) return '/personal';
  const trimmed = rawNextUrl.trim();
  if (
    !trimmed ||
    UNSAFE_NEXT_URL_PATTERN.test(trimmed) ||
    decodeNextUrlForCheck(trimmed) === null
  ) {
    return '/personal';
  }
  const candidate = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const normalized = normalizeAuthRedirectPath(
    candidate,
    redirectOrigin,
    '/personal'
  );
  if (
    !normalized.startsWith('/') ||
    UNSAFE_NEXT_URL_PATTERN.test(normalized) ||
    decodeNextUrlForCheck(normalized) === null
  ) {
    return '/personal';
  }
  return normalized;
}

/**
 * Validates a redirect URL to prevent open redirects.
 * Allows:
 * - Relative paths (same origin)
 * - Same-origin absolute URLs
 * - Trusted internal app domains and registered external app origins
 * - Managed *.tuturuuu.com URLs for temporary internal app subdomains, only
 *   when this request is itself on the shared-cookie tuturuuu.com domain
 */
async function validateRedirectUrl(
  parsedUrl: string,
  requestOrigin: string,
  request: NextRequest
): Promise<{
  url: string;
  isExternal: boolean;
  targetApp: string | null;
} | null> {
  try {
    const decodedUrl = resolveParsedReturnUrl(parsedUrl);

    // Relative paths are always safe (same origin)
    if (decodedUrl.startsWith('/')) {
      return {
        url: normalizeAuthRedirectPath(decodedUrl, requestOrigin, '/'),
        isExternal: false,
        targetApp: null,
      };
    }

    // Validate absolute URLs
    const url = new URL(decodedUrl);

    // Only allow http/https protocols
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }

    const target = resolveWorldsApexTarget(url);
    if (target !== undefined) {
      if (!target || url.pathname !== target.verifyTokenPath) return null;
      return { url: decodedUrl, isExternal: true, targetApp: target.targetApp };
    }

    const internalAppDomain = getAppDomainByUrl(decodedUrl);
    const requestAppDomain = getAppDomainByUrl(requestOrigin);

    if (internalAppDomain) {
      const canonicalUrl = internalAppDomain.canonicalUrl;
      const canonicalOrigin = new URL(canonicalUrl).origin;
      const isSameOrigin = canonicalOrigin === requestOrigin;
      const isSameApp = requestAppDomain?.name === internalAppDomain.name;

      return {
        url: isSameOrigin
          ? normalizeAuthRedirectPath(canonicalUrl, requestOrigin, '/')
          : canonicalUrl,
        isExternal: !(isSameOrigin || isSameApp),
        targetApp: isSameOrigin || isSameApp ? null : internalAppDomain.name,
      };
    }

    const managedReturnUrl = normalizeManagedTuturuuuReturnUrl(decodedUrl, {
      currentHost: request,
    });

    if (managedReturnUrl) {
      return {
        url: managedReturnUrl,
        isExternal: false,
        targetApp: null,
      };
    }

    // Check if it's a same-origin URL
    if (url.origin === requestOrigin) {
      return {
        url: normalizeAuthRedirectPath(decodedUrl, requestOrigin, '/'),
        isExternal: false,
        targetApp: null,
      };
    }

    // Check if it's a trusted internal app domain or registered external app.
    const targetApp = (await getExternalAppByReturnUrl(decodedUrl))?.id ?? null;
    if (targetApp) {
      return { url: decodedUrl, isExternal: true, targetApp };
    }

    // Untrusted external URL
    console.warn('[auth/callback] Untrusted returnUrl', {
      returnUrl: decodedUrl,
    });
    return null;
  } catch {
    // Invalid URL format
    return null;
  }
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const requestUrl = new URL(request.url);
  const redirectOrigin = resolveAuthRedirectOrigin({
    currentOrigin: requestUrl.origin,
    preserveCurrentManagedOrigin: true,
  });

  // Parse and validate query parameters
  const parseResult = queryParamsSchema.safeParse({
    code: requestUrl.searchParams.get('code'),
    returnUrl: requestUrl.searchParams.get('returnUrl'),
    nextUrl: requestUrl.searchParams.get('nextUrl'),
    multiAccount: requestUrl.searchParams.get('multiAccount'),
  });

  if (!parseResult.success) {
    console.warn('[auth/callback] Invalid query parameters', {
      error: parseResult.error.message,
    });
    const loginUrl = new URL('/login', redirectOrigin);
    loginUrl.searchParams.set('error', 'invalid_callback');
    return NextResponse.redirect(loginUrl);
  }

  const { code, returnUrl } = parseResult.data;
  const navigate = () =>
    navigateToDestination(
      request,
      requestUrl,
      redirectOrigin,
      parseResult.data
    );
  if (!code) return navigate();

  return exchangeSignInCode(request, code, returnUrl, redirectOrigin, navigate);
}

async function exchangeSignInCode(
  request: NextRequest,
  code: string,
  returnUrl: string | null,
  redirectOrigin: string,
  navigate: () => Promise<NextResponse>
) {
  const supabase = await createClient();

  const finishSignIn = await trackWebIdentity(request);
  let sessionExchanged = false;
  function redirectAfterExchange(destination: URL) {
    const response = NextResponse.redirect(destination);
    return sessionExchanged ? finishSignIn(response) : response;
  }
  const clearLocalSession = async () => {
    try {
      const result = await supabase.auth.signOut({ scope: 'local' });
      if (result?.error) {
        console.error('[auth/callback] Failed to clear local session');
      }
    } catch {
      console.error('[auth/callback] Failed to clear local session');
    }
  };
  try {
    // Exchange the code for a session
    const googleActor = await readGoogleLoginFlow(code);
    const exchangeResult = await supabase.auth.exchangeCodeForSession(code);
    if (exchangeResult?.error) {
      throw exchangeResult.error;
    }
    sessionExchanged = true;
    if (
      !isAzureSessionTenantAllowed(
        exchangeResult?.data?.session,
        process.env.TUTURUUU_AZURE_TENANT_ID
      )
    ) {
      await clearLocalSession();
      const loginUrl = new URL('/login', redirectOrigin);
      loginUrl.searchParams.set('error', 'azure_tenant_restricted');
      return redirectAfterExchange(loginUrl);
    }
    const session = exchangeResult?.data?.session;
    if (googleActor && session?.user.id === googleActor) {
      await recordGoogleLogin(supabase, session.access_token, googleActor);
    }
  } catch (error) {
    if (sessionExchanged) await clearLocalSession();
    const diagnosticCode = createAuthDiagnosticCode('oauth_callback_exchange');
    logAuthDiagnostic({
      authMethod: 'oauth',
      code: diagnosticCode,
      error,
      level: 'warn',
      message: '[auth/callback] Failed to exchange code for session',
      request,
      returnUrlKind: getReturnUrlKind(returnUrl, redirectOrigin),
      route: '/api/auth/callback',
      stage: 'oauth_callback_exchange',
    });
    // Return safe error response without leaking details
    const loginUrl = new URL('/login', redirectOrigin);
    loginUrl.searchParams.set('error', 'auth_failed');
    loginUrl.searchParams.set('diagnosticCode', diagnosticCode);
    return redirectAfterExchange(loginUrl);
  }

  return finishSignIn(await navigate());
}

async function navigateToDestination(
  request: NextRequest,
  requestUrl: URL,
  redirectOrigin: string,
  {
    returnUrl: _returnUrl,
    nextUrl: _nextUrl,
    multiAccount,
  }: Pick<
    z.output<typeof queryParamsSchema>,
    'returnUrl' | 'nextUrl' | 'multiAccount'
  >
) {
  // If in multi-account mode, redirect to the add-account page
  if (multiAccount) {
    const addAccountUrl = new URL('/add-account', redirectOrigin);
    if (_returnUrl) {
      const validated = await validateRedirectUrl(
        _returnUrl,
        redirectOrigin,
        request
      );
      if (validated) {
        addAccountUrl.searchParams.set('returnUrl', validated.url);
      }
    }
    return NextResponse.redirect(addAccountUrl);
  }

  // External destinations require a separate confirmation.
  if (_returnUrl) {
    const validated = await validateRedirectUrl(
      _returnUrl,
      redirectOrigin,
      request
    );

    if (validated) {
      if (validated.isExternal && validated.targetApp) {
        // External app - return to the login page first so the user confirms
        // the active platform account before a cross-app token is generated.
        // Only a registered return target carries the app's S256 challenge
        // back; cross-app-return revalidates both before minting.
        const loginUrl = new URL('/login', redirectOrigin);
        loginUrl.searchParams.set('returnUrl', validated.url);
        copyCrossAppPkceParams(requestUrl.searchParams, loginUrl);
        // Consent requests return to the confirmation, which shows them.
        for (const consent of ['shareProfile', 'liveClass']) {
          if (requestUrl.searchParams.get(consent) === '1') {
            loginUrl.searchParams.set(consent, '1');
          }
        }
        return NextResponse.redirect(loginUrl);
      }

      // Same-origin URL - redirect directly
      const redirectUrl = validated.url.startsWith('http')
        ? new URL(validated.url)
        : new URL(validated.url, redirectOrigin);

      return NextResponse.redirect(
        replaceLegacyOnboardingDestination(redirectUrl)
      );
    }

    // Invalid returnUrl - fall back to default
    console.warn('[auth/callback] Invalid returnUrl, using default');
  }

  // Use nextUrl (restricted to safe same-origin relative paths) or fall back to default
  const defaultPath = resolveSafeNextPath(_nextUrl, redirectOrigin);
  const redirectUrl = replaceLegacyOnboardingDestination(
    new URL(defaultPath, redirectOrigin)
  );

  return NextResponse.redirect(redirectUrl);
}
