import { clearAppSessionCookie } from '@tuturuuu/auth/app-session';
import {
  finishWebIdentityChange,
  trackWebIdentity,
} from '@/lib/auth/web-identity';
import { unstable_rethrow } from 'next/navigation';
import type { NextRequest } from 'next/server';
import {
  createAuthDiagnosticCode,
  logAuthDiagnostic,
} from '@/lib/auth/diagnostics';
import { logoutCurrentWebAccount } from '@/lib/auth/multi-account/vault';
import {
  accountCorsJson,
  accountCorsPreflight,
  guardAccountMutation,
} from '@/legacy-api-routes/v1/auth/accounts/cors';

export function OPTIONS(request: NextRequest) {
  return accountCorsPreflight(request);
}

export async function POST(request: NextRequest) {
  const rejection = guardAccountMutation(request);
  if (rejection) return rejection;

  const finishOnError = await trackWebIdentity(request);
  try {
    const result = await logoutCurrentWebAccount(request);
    const response = accountCorsJson(request, result, {
      status: result.errorCode === 'switch_conflict' ? 409 : 200,
    });
    if (result.success) clearAppSessionCookie(response);
    if (result.success || result.redirectTo === '/login') {
      finishWebIdentityChange(response);
    }
    return response;
  } catch (error) {
    unstable_rethrow(error);

    const diagnosticCode = createAuthDiagnosticCode('account_logout');
    logAuthDiagnostic({
      authMethod: 'multi-account',
      code: diagnosticCode,
      error,
      message: 'Failed to log out current multi-account entry',
      request,
      route: '/api/v1/auth/accounts/logout',
      stage: 'account_logout',
    });

    const response = accountCorsJson(
      request,
      { diagnosticCode, error: 'Failed to log out account' },
      { status: 500 }
    );
    return finishOnError(response, true);
  }
}
