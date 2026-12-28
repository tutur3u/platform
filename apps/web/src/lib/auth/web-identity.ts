import { createAccountSwitchAuth } from '@tuturuuu/supabase/next/server';
import { setResponseCookies } from '@tuturuuu/utils/response-cookies';
import type { NextResponse } from 'next/server';

// Cookie snapshots are a cleanup hint only. Admission verifies the provider
// independently. Never refresh a session or make sign-in depend on this read.
async function snapshot(request: Request) {
  try {
    const reader = await createAccountSwitchAuth(request);
    return (await reader.readOutgoing())?.user.id ?? null;
  } catch {
    return undefined;
  }
}

export async function trackWebIdentity(request: Request) {
  const before = request.headers.has('cookie') ? await snapshot(request) : null;
  return async <T extends NextResponse>(response: T, allowLogout = false) => {
    if (!before) return response;
    const after = await snapshot(request);
    return (after && before !== after) || (allowLogout && after === null)
      ? finishWebIdentityChange(response)
      : response;
  };
}

export function finishWebIdentityChange<T extends NextResponse>(response: T) {
  setResponseCookies(
    response,
    [
      '__Secure-worlds_session',
      '__Secure-worlds_login_state',
      '__Secure-worlds_join',
    ].map((name) => ({
      name,
      value: '',
      path: '/worlds',
      maxAge: 0,
      secure: true,
      httpOnly: true,
      sameSite: 'lax' as const,
    }))
  );
  return response;
}
