import type { NextRequest } from 'next/server';
import type { GuardOptions } from './api-proxy-guard';
import { verifiedSessionActorEnabled } from './api-proxy-guard-flags';
import { enforceRequiredMfaRequest } from './required-mfa-runtime';
import { recheckStoredSession } from './required-mfa-session-state';

/**
 * Verifies account assurance for a proxied API request and returns the
 * verified actors that key the rate limits.
 *
 * `local` (default) reads assurance here with an admin client. `web` is for a
 * satellite that holds no service-role key and forwards the caller's own
 * credentials to Web, which re-derives the session and assurance itself; the
 * proxy then neither verifies nor trusts any assurance claim, so no verified
 * actor keys the rate limits.
 */
export async function verifyProxyAssurance(
  req: NextRequest,
  options: GuardOptions,
  trustedBypass: boolean
) {
  let bearerActor: string | null = null;
  let sessionActor: string | null = null;
  if (options.assuranceAuthority === 'web' || trustedBypass)
    return { response: null, bearerActor, sessionActor, recheck: () => null };
  const response = await enforceRequiredMfaRequest(
    req,
    options.useVerifiedBearerActor
      ? (userId) => {
          bearerActor = userId;
        }
      : undefined,
    verifiedSessionActorEnabled()
      ? {
          onVerifiedSessionActor: (userId) => {
            sessionActor = userId;
          },
          sessionActorTargetApps: options.sessionActorTargetApps,
        }
      : undefined
  );
  return {
    response,
    bearerActor,
    sessionActor,
    /** Run this once the request body has been read. */
    recheck: () => recheckStoredSession(req),
  };
}
