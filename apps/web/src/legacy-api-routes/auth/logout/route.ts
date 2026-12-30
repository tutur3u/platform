import { isDesktopAccountAction } from '@/lib/auth/desktop-account-action';
import { finishWebIdentityChange } from '@/lib/auth/web-identity';
import { MFA_MOBILE_APPROVAL_COOKIE_NAME } from '@tuturuuu/auth/mfa-mobile-approval';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import {
  accountCorsJson,
  guardAccountOrigin,
} from '../../v1/auth/accounts/cors';
import { revokeSignOutCredentials } from '@/lib/auth/sign-out-credentials';

export async function POST(request: Request) {
  // Browser logout is a bodyless POST, so only the origin guard applies.
  const sameOriginWithoutOriginHeader =
    !request.headers.has('origin') &&
    request.headers.get('sec-fetch-site') === 'same-origin';
  // The desktop app also ends a session that never got past its second step.
  if (!sameOriginWithoutOriginHeader && !isDesktopAccountAction(request)) {
    const rejected = guardAccountOrigin(request);
    if (rejected) return rejected;
  }

  const supabase = await createClient();
  const { user } = await resolveAuthenticatedSessionUser(supabase);

  // Revoke while the session still authorizes the RPC. Never throws, so
  // sign-out always runs.
  if (user) await revokeSignOutCredentials(user.id, supabase);

  const { error } = await supabase.auth.signOut({
    scope: 'local',
  });

  if (error) return accountCorsJson(request, { error }, { status: 500 });

  const response = accountCorsJson(request, { success: true });
  response.cookies.set(MFA_MOBILE_APPROVAL_COOKIE_NAME, '', {
    maxAge: 0,
    path: '/',
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  });

  return finishWebIdentityChange(response);
}
