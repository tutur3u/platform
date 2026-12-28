import { trackWebIdentity } from '@/lib/auth/web-identity';
import { clearAppSessionCookie } from '@tuturuuu/auth/app-session';
import { unstable_rethrow } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import {
  createAuthDiagnosticCode,
  logAuthDiagnostic,
} from '@/lib/auth/diagnostics';
import { switchWebAccount } from '@/lib/auth/multi-account/vault';
import {
  accountCorsJson,
  accountCorsPreflight,
  guardAccountMutation,
} from '@/legacy-api-routes/v1/auth/accounts/cors';

const switchSchema = z.object({
  accountId: z.string().min(1).max(200),
  currentRoute: z.string().max(2048).nullable().optional(),
  targetRoute: z.string().max(2048).nullable().optional(),
});

export function OPTIONS(request: NextRequest) {
  return accountCorsPreflight(request);
}

export async function POST(request: NextRequest) {
  const rejection = guardAccountMutation(request);
  if (rejection) return rejection;

  try {
    const parsed = switchSchema.safeParse(
      await request.json().catch(() => null)
    );

    if (!parsed.success) {
      return accountCorsJson(
        request,
        { error: 'Invalid request body' },
        { status: 400 }
      );
    }

    const { accountId, ...payload } = parsed.data;
    const finishSwitch = await trackWebIdentity(request);
    const result = await switchWebAccount(request, accountId, payload);
    if (!result.success) {
      const status = result.errorCode === 'switch_conflict' ? 409 : 410;
      const diagnosticCode = createAuthDiagnosticCode('account_switch');
      logAuthDiagnostic({
        authMethod: 'multi-account',
        code: diagnosticCode,
        error: result.error,
        level: 'warn',
        message: 'Failed to switch multi-account vault entry',
        request,
        route: '/api/v1/auth/accounts/switch',
        stage: 'account_switch',
        status,
      });

      return accountCorsJson(
        request,
        { ...result, diagnosticCode },
        { status }
      );
    }

    const response = accountCorsJson(request, result);
    // Drop any previous-account app-session cookies on the shared origin so
    // mounted apps and satellites re-derive claims from the newly switched
    // Supabase session instead of reading stale tokens.
    clearAppSessionCookie(response);
    return finishSwitch(response);
  } catch (error) {
    unstable_rethrow(error);

    const diagnosticCode = createAuthDiagnosticCode('account_switch');
    logAuthDiagnostic({
      authMethod: 'multi-account',
      code: diagnosticCode,
      error,
      message: 'Failed to switch multi-account vault entry',
      request,
      route: '/api/v1/auth/accounts/switch',
      stage: 'account_switch',
    });

    return accountCorsJson(
      request,
      { diagnosticCode, error: 'Failed to switch account' },
      { status: 500 }
    );
  }
}
