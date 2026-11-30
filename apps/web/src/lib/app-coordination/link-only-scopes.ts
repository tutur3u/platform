import {
  isUpskiiMeetMutationScope,
  UPSKII_APP_ID,
  UPSKII_LINK_WRITE_SCOPE,
  UPSKII_LIVE_CLASS_CONSENT_SCOPE,
  UPSKII_MEET_MUTATION_SCOPES,
} from '@/lib/integrations/upskii/constants';

/**
 * Scopes that authorise a single account-link write. An exchange that issues
 * one returns a bearer carrying only link scopes, alive for at most
 * {@link LINK_ONLY_BEARER_TTL_SECONDS}, and no refresh token, so a leaked
 * bearer cannot outlive the link ceremony.
 */
export const LINK_ONLY_SCOPES: readonly string[] = [
  UPSKII_LINK_WRITE_SCOPE,
  ...Object.values(UPSKII_MEET_MUTATION_SCOPES),
  UPSKII_LIVE_CLASS_CONSENT_SCOPE,
];

export const LINK_ONLY_BEARER_TTL_SECONDS = 120;

export function isLinkOnlyScope(scope: string) {
  return LINK_ONLY_SCOPES.includes(scope);
}

export function hasLinkOnlyScope(scopes: readonly string[]) {
  return scopes.some(isLinkOnlyScope);
}

export function filterUpskiiMeetExchangeScopes(
  scopes: string[],
  requestedScopes: readonly string[],
  app: { id: string; requirePkce?: boolean | null },
  signIn: boolean
) {
  const canGrantMeetConsent =
    app.id === UPSKII_APP_ID &&
    app.requirePkce === true &&
    signIn &&
    requestedScopes.includes(UPSKII_LINK_WRITE_SCOPE);

  return scopes.filter(
    (scope) =>
      !isUpskiiMeetMutationScope(scope) ||
      (canGrantMeetConsent && requestedScopes.includes(scope))
  );
}

/**
 * Adds the live-class consent to an Upskii link bearer only when the user
 * approved it on the confirmation that minted this PKCE-bound handoff, as
 * recorded in its session transfer.
 */
export function withUpskiiLiveClassConsent(
  scopes: string[],
  transferScopes: readonly string[],
  targetApp: string
) {
  return targetApp === UPSKII_APP_ID &&
    scopes.includes(UPSKII_LINK_WRITE_SCOPE) &&
    transferScopes.includes(UPSKII_LIVE_CLASS_CONSENT_SCOPE)
    ? [...scopes, UPSKII_LIVE_CLASS_CONSENT_SCOPE]
    : scopes;
}
