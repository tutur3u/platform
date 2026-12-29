import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { AppCoordinationTokenClaims } from './app-coordination-token';
import { bindCurrentMfaFactor } from './required-mfa-lineage';
import {
  allowsSessionRenewal,
  type MfaSessionProof,
  readRequiredMfaPolicy,
  satisfiesRequiredMfaPolicy,
} from './required-mfa-policy';

/** Claims must already be signature/scope/target verified by the caller. */
export async function isRequiredMfaAppSessionAllowed(
  claims: AppCoordinationTokenClaims
) {
  return (
    (await resolveRequiredMfaAppSessionAuthority(claims)).status === 'allowed'
  );
}

export function resolveRequiredMfaAppSessionAuthority(
  claims: AppCoordinationTokenClaims,
  options: { now?: Date } = {}
) {
  return resolveRequiredMfaProofAuthority(
    claims.sub,
    claims.mfa ?? null,
    options
  );
}

type RequiredMfaAuthority =
  | { status: 'denied' }
  | { status: 'allowed'; required: false }
  | { status: 'allowed'; required: true; proof: MfaSessionProof };

export async function isRequiredMfaProofAllowed(
  userId: string,
  proof: MfaSessionProof | null
) {
  return (
    (await resolveRequiredMfaProofAuthority(userId, proof)).status === 'allowed'
  );
}

/** Whether a signed session with this proof may be renewed. Throws when the
 * account can't be read, so the caller can answer with a retryable error. */
export async function isSessionRenewalAllowed(
  userId: string,
  proof: MfaSessionProof | null,
  onAllowed?: (user: SupabaseUser) => void
) {
  const result = await resolveRequiredMfaProofAuthority(userId, proof, {
    renewal: true,
    onAllowed,
  });
  return result.status === 'allowed';
}

async function resolveRequiredMfaProofAuthority(
  userId: string,
  proof: MfaSessionProof | null,
  options: {
    now?: Date;
    renewal?: boolean;
    onAllowed?: (user: SupabaseUser) => void;
  } = {}
): Promise<RequiredMfaAuthority> {
  const admin = await createAdminClient({ noCookie: true });
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error) throw new Error('Account security is unavailable');
  if (!data.user || data.user.id !== userId) return { status: 'denied' };
  if (
    data.user.banned_until &&
    Date.parse(data.user.banned_until) > (options.now?.getTime() ?? Date.now())
  )
    return { status: 'denied' };
  const policy = readRequiredMfaPolicy(data.user.app_metadata);
  if (!policy.required) {
    if (options.renewal && !allowsSessionRenewal(data.user, proof))
      return { status: 'denied' };
    options.onAllowed?.(data.user);
    return { status: 'allowed', required: false };
  }
  if (
    !proof ||
    !satisfiesRequiredMfaPolicy(
      policy,
      proof,
      Math.floor((options.now?.getTime() ?? Date.now()) / 1000)
    )
  )
    return { status: 'denied' };
  const boundProof = await bindCurrentMfaFactor(admin, userId, proof);
  if (boundProof) options.onAllowed?.(data.user);
  return boundProof
    ? { status: 'allowed', required: true, proof: boundProof }
    : { status: 'denied' };
}
