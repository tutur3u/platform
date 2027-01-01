import {
  createAdminClient,
  createDetachedClient,
} from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { isUserCurrentlySuspended } from '@tuturuuu/utils/abuse-protection/user-suspension';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { isRetryableAuthError } from '@tuturuuu/utils/request-verified-user';
import { checkRequiredAccountMfa } from '@tuturuuu/utils/required-mfa-request';
import { z } from 'zod';
import { readExternalSessionState } from '@/lib/auth/external-session-state';

/** There is no usable session here: sign in, or finish the second step. */
const SIGN_IN = 401;
const REFUSED = 403;
/** Nothing was decided. The same request may succeed later. */
const TRY_LATER = 503;

const bearer = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
const teamAddress = /@tuturuuu\.com$/i;
const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Accept only a live, first-party provider session. Never refresh or use cookies. */
export async function desktopSession(
  request: Request,
  requireStaffIdentity: boolean
) {
  const { headers } = request;
  if (
    headers.has('cookie') ||
    headers.has('x-api-key') ||
    headers.has('proxy-authorization')
  )
    return REFUSED;
  // The download Worker sends just the provider access token. A detached
  // client cannot fall back to a browser cookie or rotate a refresh token.
  const token = bearer.exec(headers.get('authorization') ?? '')?.[1];
  if (!token) return SIGN_IN;
  const { auth } = createDetachedClient();
  const verified = await auth.getClaims(token);
  if (isRetryableAuthError(verified.error)) return TRY_LATER;
  const claims = verified.data?.claims;
  if (
    verified.error ||
    !claims ||
    claims.role !== 'authenticated' ||
    claims.is_anonymous === true ||
    // A session that the account gave to another app is not the person here.
    claims.client_id !== undefined ||
    !Number.isSafeInteger(claims.exp) ||
    claims.exp <= nowSeconds() ||
    !z.uuid().safeParse(claims.sub).success
  ) {
    return SIGN_IN;
  }
  const sessionId = z.uuid().safeParse(claims.session_id);
  if (!sessionId.success) return SIGN_IN;

  const current = await auth.getUser(token);
  if (isRetryableAuthError(current.error)) return TRY_LATER;
  const user = current.data.user;
  if (current.error || !user || user.id !== claims.sub) return SIGN_IN;
  if (
    user.is_anonymous ||
    !user.app_metadata ||
    !user.email_confirmed_at ||
    // A team address needs a verified team account, never an invitation.
    (requireStaffIdentity &&
      teamAddress.test(user.email ?? '') &&
      !isVerifiedTuturuuuStaffSession(user))
  ) {
    return REFUSED;
  }

  const admin = (await createAdminClient({
    noCookie: true,
  })) as TypedSupabaseClient;

  // Keep the policy check on this exact pair of verified results. Calling
  // getClaims() without the token would look for a different session.
  const [state, suspended, assurance] = await Promise.all([
    readExternalSessionState(admin, user.id, sessionId.data),
    isUserCurrentlySuspended(user.id),
    checkRequiredAccountMfa(
      request,
      {
        createAdminClient: async () => admin,
        createUserClient: async () =>
          ({
            auth: {
              getUser: async () => current,
              getClaims: async () => verified,
            },
          }) as unknown as TypedSupabaseClient,
        nowSeconds,
      },
      { userId: user.id }
    ),
  ]);

  if (
    !state.ok ||
    typeof suspended !== 'boolean' ||
    assurance.status === 'unavailable'
  ) {
    return TRY_LATER;
  }
  if (suspended) return REFUSED;
  const now = Date.now();
  if (
    state.session === null ||
    (state.session.sessionExpiresAt !== null &&
      Date.parse(state.session.sessionExpiresAt) <= now) ||
    assurance.status !== 'allowed' ||
    assurance.userId !== user.id ||
    [assurance.proof?.expiresAt, assurance.approvalEndsAt].some(
      (end) => end !== undefined && end * 1000 <= now
    ) ||
    claims.exp * 1000 <= now
  ) {
    return SIGN_IN;
  }

  return {
    userId: user.id,
    db: admin.schema('private') as unknown as {
      rpc(
        name: string,
        args: Record<string, unknown>
      ): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
    },
    valid: () => {
      const at = Date.now();
      return (
        claims.exp * 1000 > at &&
        (state.session?.sessionExpiresAt === null ||
          Date.parse(state.session?.sessionExpiresAt ?? '') > at) &&
        [assurance.proof?.expiresAt, assurance.approvalEndsAt].every(
          (end) => end === undefined || end * 1000 > at
        )
      );
    },
  };
}
