import { getAppSessionUserFromRequest } from '@tuturuuu/auth/app-session';
import { verifyCliAccessToken } from '@tuturuuu/auth/cli-session';
import { resolveSupabaseSessionRequest } from '@tuturuuu/auth/supabase-session-user';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isExactTuturuuuDotComEmail } from '@tuturuuu/utils/email/client';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { isQaTestAccount } from '@tuturuuu/utils/qa-test-account';
import { NextResponse } from 'next/server';

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' };

export type GuestVerificationStaffAuthResult =
  | {
      ok: true;
      sbAdmin: TypedSupabaseClient;
      user: { id: string; email: string };
      authMode: 'bearer' | 'cookie';
    }
  | {
      ok: false;
      response: NextResponse;
    };

function deny(status: 401 | 403 | 503, error: string) {
  return {
    ok: false as const,
    response: NextResponse.json({ error }, { status, headers: NO_STORE }),
  };
}

function hasSameOriginWriteIntent(request: Request) {
  const origin = request.headers.get('origin');
  const expectedOrigin = new URL(request.url).origin;
  if (origin) return origin === expectedOrigin;
  return request.headers.get('sec-fetch-site') === 'same-origin';
}

/**
 * Staff-only gate for reading or mutating guest verification overrides.
 *
 * Enforced server-side on EVERY request:
 * - Explicit Authorization: Bearer token (CLI `ttr_app_*`, infra app token, or
 *   Supabase JWT) never falls back to browser cookies.
 * - Cookie-authenticated mutations require same-origin write intent.
 * - Fresh Auth lookup verifies confirmed exact `@tuturuuu.com` email, verified
 *   staff identity, not banned, and NEVER a QA test account (including `--staff`
 *   QA hosts).
 * - Fresh root workspace membership lookup requires active `MEMBER` status in
 *   `ROOT_WORKSPACE_ID`.
 */
export async function authorizeGuestVerificationStaffRequest(
  request: Request,
  options: { method?: 'GET' | 'POST' } = {}
): Promise<GuestVerificationStaffAuthResult> {
  const credential = request.headers.get('authorization');
  const bearer = credential?.match(/^Bearer\s+(\S+)$/iu)?.[1];
  const authMode: 'bearer' | 'cookie' = credential ? 'bearer' : 'cookie';

  if (authMode === 'cookie' && options.method === 'POST') {
    if (!hasSameOriginWriteIntent(request)) {
      return deny(403, 'Forbidden');
    }
  }

  let candidateUserId: string | null = null;
  if (credential) {
    if (!bearer) return deny(401, 'Unauthorized');
    if (bearer.startsWith('ttr_app_')) {
      const cli = verifyCliAccessToken(bearer);
      if (cli.ok) {
        candidateUserId = cli.claims.sub;
      } else {
        const infra = getAppSessionUserFromRequest(
          { headers: new Headers({ authorization: credential }) },
          { targetApp: 'infra' }
        );
        candidateUserId = infra?.id ?? null;
      }
    } else {
      const bearerRequest = new Request(request.url, {
        headers: { authorization: `Bearer ${bearer}` },
      });
      const resolved = await resolveSupabaseSessionRequest(bearerRequest).catch(
        () => ({ user: null })
      );
      candidateUserId = resolved.user?.id ?? null;
    }
  } else {
    const cookieUser = await getSatelliteAppSessionUser('infra');
    candidateUserId = cookieUser?.id ?? null;
  }

  if (!candidateUserId) {
    return deny(401, 'Unauthorized');
  }

  const sbAdmin = (await createAdminClient({
    noCookie: true,
  })) as TypedSupabaseClient;
  const { data, error } = await sbAdmin.auth.admin
    .getUserById(candidateUserId)
    .catch(() => ({
      data: { user: null },
      error: new Error('Identity verification unavailable'),
    }));
  if (error) {
    return deny(503, 'Unable to verify staff access');
  }

  const currentUser = data.user;
  if (
    !currentUser ||
    currentUser.id !== candidateUserId ||
    !currentUser.email ||
    !currentUser.email_confirmed_at ||
    !isExactTuturuuuDotComEmail(currentUser.email) ||
    !isVerifiedTuturuuuStaffSession(currentUser) ||
    isQaTestAccount(currentUser) ||
    (currentUser.banned_until &&
      Date.parse(currentUser.banned_until) > Date.now())
  ) {
    return deny(403, 'Forbidden');
  }

  try {
    const { data: membership, error: membershipError } = await sbAdmin
      .from('workspace_members')
      .select('user_id')
      .eq('ws_id', ROOT_WORKSPACE_ID)
      .eq('user_id', currentUser.id)
      .eq('type', 'MEMBER')
      .maybeSingle();
    if (membershipError) throw membershipError;
    if (!membership) {
      return deny(403, 'Forbidden');
    }
  } catch {
    return deny(503, 'Unable to verify staff access');
  }

  return {
    ok: true,
    sbAdmin,
    user: { id: currentUser.id, email: currentUser.email.toLowerCase() },
    authMode,
  };
}
