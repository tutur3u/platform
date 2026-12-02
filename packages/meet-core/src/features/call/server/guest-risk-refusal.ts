/** Error code for a guest request that arrives without a trusted client IP. */
export const MEET_GUEST_NETWORK_UNTRUSTED = 'MEET_GUEST_NETWORK_UNTRUSTED';

/**
 * Only an explicit local development build may run unverified guest steps
 * without a trusted client IP. A missing `cf-connecting-ip` anywhere else is
 * refused, because a zone can strip it and the request would otherwise share
 * one budget and skip the IP block lookup.
 */
export function meetGuestLocalDevelopment() {
  return process.env.NODE_ENV === 'development';
}

/** Whether an unverified step must be refused for lack of a client IP. */
export function meetGuestNetworkUntrusted(
  ip: string | undefined,
  event: unknown,
  localDevelopment = meetGuestLocalDevelopment
) {
  return !ip && (Boolean(event) || !localDevelopment());
}

/**
 * The `403` for a guest step the risk check refused. A request without a
 * trusted client IP gets its own code so the guest is told to try another
 * network or browser instead of retrying the same check.
 */
export function meetGuestRiskRefusal(
  risk: { untrustedNetwork?: true } | undefined,
  headers: Record<string, string>
) {
  return Response.json(
    risk?.untrustedNetwork
      ? { error: 'Untrusted network', code: MEET_GUEST_NETWORK_UNTRUSTED }
      : {
          error: 'Verification required',
          code: 'MEET_GUEST_VERIFICATION_REQUIRED',
        },
    { status: 403, headers }
  );
}
