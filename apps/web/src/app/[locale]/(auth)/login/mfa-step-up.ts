import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { requiresAccountMfa } from '@tuturuuu/utils/required-mfa-browser';
import { useCallback } from 'react';

type SearchParamsLike = Pick<URLSearchParams, 'get'>;

/**
 * How `/login` treats an `mfa` hint from a relying page.
 *
 * - `challenge` (`mfa=required`): sent by Web's own pages, and by an app on a
 *   host outside the shared cookie domain. An approve-on-phone counts there, so
 *   the challenge offers it.
 * - `code` (`mfa=totp`): sent by the SSO consent page and by every app outside
 *   Web that gets the browser session (mounted apps and `*.tuturuuu.com`). They
 *   need the authenticator code on that session; a mobile approval cannot
 *   satisfy them.
 *
 * A hint can only add a requirement: it never skips sign-in, enrolment or a
 * challenge, and it never changes where the sign-in returns to.
 */
export type MfaStepUpHint = 'none' | 'challenge' | 'code' | 'fresh-code';

export function readMfaStepUpHint(
  searchParams: SearchParamsLike
): MfaStepUpHint {
  switch (searchParams.get('mfa')) {
    case 'required':
      return 'challenge';
    case 'totp':
      return 'code';
    case 'fresh-totp':
      return 'fresh-code';
    default:
      return 'none';
  }
}

/**
 * Whether the sign-in must show the MFA challenge or the required
 * enrolment before continuing. UX routing only; server and database gates
 * stay authoritative.
 *
 * - Without a hint this is exactly the account policy check.
 * - With a hint, a session that is still at aal1 while a verified factor
 *   would lift it to aal2 is always challenged.
 * - Only the `code` hint stops a mobile approval from counting.
 * - Accounts without a verified factor keep today's policy: required
 *   enrolment only when the account requires MFA.
 */
export async function requiresLoginMfa(
  client: TypedSupabaseClient,
  { stepUp }: { stepUp: MfaStepUpHint }
) {
  if (
    await requiresAccountMfa(client, {
      acceptMobileApproval: !needsAuthenticatorCode(stepUp),
    })
  ) {
    return true;
  }

  if (stepUp === 'none') return false;

  const { data, error } =
    await client.auth.mfa.getAuthenticatorAssuranceLevel();
  // A failed read throws, as the policy check does; it never skips ahead.
  if (error) throw error;
  return (
    data.nextLevel === 'aal2' &&
    (stepUp === 'fresh-code' || data.currentLevel === 'aal1')
  );
}

function needsAuthenticatorCode(stepUp: MfaStepUpHint) {
  return stepUp === 'code' || stepUp === 'fresh-code';
}

export function loginNeedsAuthenticatorCode(searchParams: SearchParamsLike) {
  return needsAuthenticatorCode(readMfaStepUpHint(searchParams));
}

/** The login's MFA check, bound to the current step-up hint. */
export function useLoginMfaCheck(
  client: TypedSupabaseClient,
  searchParams: SearchParamsLike
) {
  const stepUp = readMfaStepUpHint(searchParams);
  return useCallback(
    () => requiresLoginMfa(client, { stepUp }),
    [client, stepUp]
  );
}
