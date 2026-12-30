import type { NextRequest } from 'next/server';
import {
  jsonWithAuthRateLimitDiagnostics,
  optionsWithCors,
} from '@/legacy-api-routes/v1/auth/mobile/shared';
import {
  createAuthDiagnosticCode,
  logAuthDiagnostic,
} from '@/lib/auth/diagnostics';
import {
  MOBILE_PROVIDER_LOGIN_ENDPOINT,
  mobileProviderLogin,
  providerLoginError,
} from '@/lib/auth/mobile-provider-login';

export function OPTIONS() {
  return optionsWithCors();
}

export async function POST(request: NextRequest) {
  let result: Awaited<ReturnType<typeof mobileProviderLogin>>;
  try {
    result = await mobileProviderLogin(request);
  } catch (error) {
    const diagnosticCode = createAuthDiagnosticCode('provider_login');
    logAuthDiagnostic({
      authMethod: 'provider',
      client: 'mobile',
      code: diagnosticCode,
      error,
      message: 'Mobile provider login failed',
      request,
      route: MOBILE_PROVIDER_LOGIN_ENDPOINT,
      stage: 'provider_login',
    });
    result = providerLoginError('PROVIDER_LOGIN_FAILED', { diagnosticCode });
  }

  const response = jsonWithAuthRateLimitDiagnostics(result.body, {
    policy: 'provider-login',
    request,
    status: result.status,
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
