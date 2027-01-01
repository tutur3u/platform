import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { isRetryableAuthError } from '@tuturuuu/utils/request-verified-user';

/** Try the confirmed factors as one attempt, stopping at the first success. */
export async function verifyTotpFactors(
  mfa: TypedSupabaseClient['auth']['mfa'],
  factorIds: readonly string[],
  code: string
) {
  let accessToken: string | null = null;
  let isLimited = false;
  for (const factorId of factorIds) {
    const { data, error } = await mfa.challengeAndVerify({
      factorId,
      code,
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
    if (isRetryableAuthError(error)) return { status: 'unavailable' } as const;
  }
  return { status: 'checked', accessToken, isLimited } as const;
}
