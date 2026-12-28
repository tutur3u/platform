import { clearAppSessionCookie } from '@tuturuuu/auth/app-session';
import { finishWebIdentityChange } from '@/lib/auth/web-identity';
import { unstable_rethrow } from 'next/navigation';
import type { NextRequest } from 'next/server';
import {
  createAuthDiagnosticCode,
  logAuthDiagnostic,
} from '@/lib/auth/diagnostics';
import { logoutAllWebAccounts } from '@/lib/auth/multi-account/vault';
import {
  accountCorsJson,
  accountCorsPreflight,
  guardAccountMutation,
} from '../cors';

export function OPTIONS(request: NextRequest) {
  return accountCorsPreflight(request);
}

export async function POST(request: NextRequest) {
  const rejection = guardAccountMutation(request);
  if (rejection) return rejection;

  try {
    const result = await logoutAllWebAccounts(request);
    const response = accountCorsJson(request, result);
    if (result.success) {
      clearAppSessionCookie(response);
      finishWebIdentityChange(response);
    }
    return response;
  } catch (error) {
    unstable_rethrow(error);

    const diagnosticCode = createAuthDiagnosticCode('account_logout_all');
    logAuthDiagnostic({
      authMethod: 'multi-account',
      code: diagnosticCode,
      error,
      message: 'Failed to log out all multi-account entries',
      request,
      route: '/api/v1/auth/accounts/logout-all',
      stage: 'account_logout_all',
    });

    // Provider sign-out may already have succeeded before vault cleanup failed.
    return finishWebIdentityChange(
      accountCorsJson(
        request,
        { diagnosticCode, error: 'Failed to log out accounts' },
        { status: 500 }
      )
    );
  }
}
