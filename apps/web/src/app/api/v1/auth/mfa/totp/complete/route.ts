import {
  hasUnclearCredential,
  requestCarriesAppSessionCredential,
} from '@tuturuuu/supabase/app-session-credentials';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  checkMFAVerifyLimit,
  clearMFAVerifyFailures,
  extractIPFromHeaders,
  recordMFAVerifyFailure,
} from '@tuturuuu/utils/abuse-protection';
import {
  clearMFAVerifySubjectFailures,
  reserveMFAVerifySubjectAttempt,
} from '@tuturuuu/utils/abuse-protection/mfa-subject-limits';
import { isRetryableAuthError } from '@tuturuuu/utils/request-verified-user';
import { checkRequiredAccountMfa } from '@tuturuuu/utils/required-mfa-request';
import { z } from 'zod';
import {
  accountCorsJson,
  guardAccountMutation,
} from '@/legacy-api-routes/v1/auth/accounts/cors';
import { isDesktopAccountAction } from '@/lib/auth/desktop-account-action';

const bodySchema = z.strictObject({ code: z.string().regex(/^\d{6}$/u) });

const isJson = (request: Request) =>
  /^\s*application\/json\s*(?:;|$)/iu.test(
    request.headers.get('content-type') ?? ''
  );

/**
 * Finishes the second step of the session in the request's own cookie with one
 * code. The caller names no authenticator: only the person's confirmed ones are
 * tried, and together they count as one attempt. The answer says `complete`
 * only once the account's own rule lets the session through. It never carries a
 * token; the server client writes the session to the cookie.
 */
export async function POST(request: Request) {
  const answer = (body: Record<string, unknown>, status: number) =>
    accountCorsJson(request, body, { status });
  const refused = () => answer({ error: 'Verification failed' }, 400);
  const unauthenticated = () => answer({ code: 'UNAUTHENTICATED' }, 401);
  const unavailable = () => answer({ code: 'AUTH_UNAVAILABLE' }, 503);
  const tooMany = (retryAfter?: number) =>
    answer({ error: 'Too many failed attempts', retryAfter }, 429);

  if (isDesktopAccountAction(request)) {
    if (!isJson(request))
      return answer({ error: 'Content-Type must be application/json' }, 415);
  } else {
    const rejected = guardAccountMutation(request);
    if (rejected) return rejected;
  }
  // Only the website's own session counts here, and only a clear one.
  if (
    request.headers.has('authorization') ||
    requestCarriesAppSessionCredential(request) ||
    hasUnclearCredential(request.headers)
  )
    return unauthenticated();

  try {
    const ipAddress = extractIPFromHeaders(request.headers);
    const addressLimit = await checkMFAVerifyLimit(ipAddress);
    if (!addressLimit.allowed) return tooMany(addressLimit.retryAfter);

    const supabase = await createClient();
    const { user, authError } = await resolveAuthenticatedSessionUser(supabase);
    if (isRetryableAuthError(authError)) return unavailable();
    if (authError || !user) return unauthenticated();

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return refused();

    // The provider returned these for the verified user just now. One whose
    // setup was never finished doesn't count.
    const factorIds = (user.factors ?? [])
      .filter(
        (factor) =>
          factor.factor_type === 'totp' && factor.status === 'verified'
      )
      .map((factor) => factor.id)
      .sort();
    const [firstId] = factorIds;
    if (!firstId) return refused();

    // Reserved before the provider is asked, so requests at the same moment
    // cannot outrun the counter. A valid code clears it.
    const subject = { userId: user.id, factorId: firstId };
    const accountLimit = await reserveMFAVerifySubjectAttempt(subject);
    if (!accountLimit.allowed) return tooMany(accountLimit.retryAfter);

    let accessToken: string | null = null;
    let isLimited = false;
    for (const factorId of factorIds) {
      const { data, error } = await supabase.auth.mfa.challengeAndVerify({
        factorId,
        code: parsed.data.code,
      });
      if (!error) {
        accessToken = data.access_token;
        break;
      }
      // Too many tries with this one. The code may belong to another one.
      if (error.status === 429) {
        isLimited = true;
        continue;
      }
      // The provider didn't look at the code, so this says nothing about it.
      if (isRetryableAuthError(error)) return unavailable();
    }
    if (!accessToken) {
      await recordMFAVerifyFailure(ipAddress);
      return isLimited ? tooMany() : refused();
    }
    await clearMFAVerifyFailures(ipAddress);
    await clearMFAVerifySubjectFailures(subject);

    // The account's rule decides, on the session that this step produced.
    const token = accessToken;
    const admin = (await createAdminClient({
      noCookie: true,
    })) as TypedSupabaseClient;
    const assurance = await checkRequiredAccountMfa(
      request,
      {
        createAdminClient: async () => admin,
        createUserClient: async () =>
          ({
            auth: {
              getUser: () => admin.auth.getUser(token),
              getClaims: () => admin.auth.getClaims(token),
            },
          }) as unknown as TypedSupabaseClient,
        nowSeconds: () => Math.floor(Date.now() / 1000),
      },
      { userId: user.id }
    );
    if (assurance.status === 'allowed')
      return answer({ status: 'complete' }, 200);
    if (assurance.status === 'required')
      return answer({ code: 'MFA_REQUIRED' }, 403);
    return assurance.status === 'invalid' ? unauthenticated() : unavailable();
  } catch (error) {
    console.error('Second step could not be completed', {
      kind: error instanceof Error ? error.name : 'Unknown',
    });
    return unavailable();
  }
}
