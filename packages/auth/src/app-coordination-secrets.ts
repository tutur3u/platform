/**
 * Coordination secrets for Workers that receive their configuration as an
 * explicit environment object (Mastermind, Worlds) instead of reading
 * `process.env`. The result mirrors the shared server chain: the current
 * secret is accepted, `APP_COORDINATION_TOKEN_NEXT_SECRET` is an accept-only
 * slot, and `APP_COORDINATION_TOKEN_SIGNER=next` moves the slot to the
 * signer while the current secret stays accepted.
 */
import {
  type AppSessionRequest,
  getAppSessionTokenCandidatesFromRequest,
  hasAppLogoutFence,
  verifyAppSessionToken,
} from './app-session-core';

export const COORDINATION_CURRENT_SECRET_ENV_NAME =
  'TUTURUUU_APP_COORDINATION_SECRET';
export const COORDINATION_NEXT_SECRET_ENV_NAME =
  'APP_COORDINATION_TOKEN_NEXT_SECRET';
export const COORDINATION_SIGNER_ENV_NAME = 'APP_COORDINATION_TOKEN_SIGNER';
export const COORDINATION_NEXT_SECRET_MIN_LENGTH = 32;

export type CoordinationSecretEnvironment = {
  APP_COORDINATION_TOKEN_NEXT_SECRET?: string;
  APP_COORDINATION_TOKEN_SIGNER?: string;
  TUTURUUU_APP_COORDINATION_SECRET?: string;
};

export type CoordinationSecrets = {
  /** Every secret a token may verify against, signer first. */
  accepted: readonly [string, ...string[]];
  /** The only secret that signs. */
  signing: string;
};

/**
 * Resolves the signing secret and the accepted list, or `null` when the
 * configuration cannot be used. `null` covers a missing current secret, a
 * signer value other than the literal `current` or `next`, a slot shorter
 * than the minimum length, and `signer=next` without a slot; callers treat it
 * as "secret missing" and fail closed, never falling back to the current
 * secret.
 */
export function resolveCoordinationSecrets(
  env: CoordinationSecretEnvironment
): CoordinationSecrets | null {
  const current = env.TUTURUUU_APP_COORDINATION_SECRET?.trim();
  if (!current) return null;

  // The signer is matched literally: no trimming, no case folding. Unset or
  // empty means current; anything else that is not `current` or `next` fails.
  const configuredSigner = env.APP_COORDINATION_TOKEN_SIGNER;
  const signer = configuredSigner ? configuredSigner : 'current';
  if (signer !== 'current' && signer !== 'next') return null;

  const next = env.APP_COORDINATION_TOKEN_NEXT_SECRET?.trim() || undefined;
  if (next !== undefined && next.length < COORDINATION_NEXT_SECRET_MIN_LENGTH)
    return null;
  if (signer === 'next' && next === undefined) return null;

  if (next === undefined || next === current)
    return { accepted: [current], signing: current };
  return signer === 'next'
    ? { accepted: [next, current], signing: next }
    : { accepted: [current, next], signing: current };
}

/**
 * Runs `attempt` with every accepted secret, without stopping at the first
 * match, so the work does not reveal which slot verified. Returns the first
 * successful result, else the first failure.
 */
export function verifyWithAcceptedSecrets<R extends { ok: boolean }>(
  secrets: CoordinationSecrets,
  attempt: (secret: string) => R
): R {
  const results = secrets.accepted.map((secret) => attempt(secret));
  return results.find((result) => result.ok) ?? results[0]!;
}

/**
 * `verifyAppSessionRequestWithToken` across the accepted secrets. Each
 * credential is tried with every secret before the next credential, so the
 * request's credential order decides the subject, never the secret order.
 */
export function verifyAppSessionRequestWithAcceptedSecrets(
  request: AppSessionRequest,
  secrets: CoordinationSecrets,
  options: Omit<
    NonNullable<Parameters<typeof verifyAppSessionToken>[1]>,
    'secret'
  > = {}
) {
  if (hasAppLogoutFence(request))
    return { ok: false as const, error: 'App signed out' };
  let failure = { ok: false as const, error: 'Missing app session' };

  for (const token of getAppSessionTokenCandidatesFromRequest(request)) {
    const verification = verifyWithAcceptedSecrets(secrets, (secret) =>
      verifyAppSessionToken(token, { ...options, secret })
    );
    if (verification.ok) return { ...verification, token };
    failure = { ok: false, error: verification.error };
  }

  return failure;
}
