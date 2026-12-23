import 'server-only';
import { createHmac } from 'node:crypto';
import type { IssuancePrincipal } from '@tuturuuu/sso';
import type { BrowserState } from './browser-state';
import { hash, type SsoConfiguration } from './config';
import type { SsoAdmin } from './store';

/**
 * The values a person shares with one client, as one keyed hash. The key keeps
 * a stored hash from being matched against guessed names and addresses. A new
 * transaction secret changes every hash, so everyone is asked once more.
 */
export function claimsHash(
  config: Pick<SsoConfiguration, 'transactionSecret'>,
  clientId: string,
  person: Pick<IssuancePrincipal, 'userId' | 'email' | 'firstName' | 'lastName'>
) {
  return createHmac('sha256', config.transactionSecret)
    .update(
      JSON.stringify([
        'consent-claims',
        clientId,
        person.userId,
        person.email,
        person.firstName,
        person.lastName,
      ])
    )
    .digest('hex');
}

/**
 * Whether an approval may count beyond this request, and an earlier one for it.
 * A request that forces authentication always shows the full page, and its
 * answer covers that one sign-in.
 */
export function mayContinue({ request }: Pick<BrowserState, 'request'>) {
  return !request.forceAuthn;
}

/**
 * True when this person allowed exactly this sharing earlier in this session.
 * It asks again when the lookup fails. It decides only what the page shows; the
 * database repeats the check when it records the sign-in.
 */
export async function consentRemembered(
  admin: SsoAdmin,
  config: SsoConfiguration,
  state: BrowserState,
  actor: IssuancePrincipal
) {
  if (!mayContinue(state)) return false;
  const result = await admin.rpc('sso_consent_remembered', {
    p_ws_id: state.policy.workspaceId,
    p_client_id: state.policy.clientId,
    p_actor_id: actor.userId,
    p_session_binding_hash: hash(`${actor.userId}:${actor.sessionId}`),
    p_policy_revision: state.policy.revision,
    p_claims_hash: claimsHash(config, state.policy.clientId, actor),
  });
  if (result.error) console.error('[sso] remembered consent lookup failed');
  return !result.error && result.data === true;
}
