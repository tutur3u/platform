import { getInternalApiClient } from './client';

interface CurrentUserAiDataConsent {
  userId: string;
  granted: boolean;
  policyVersion: string | null;
}

const userAiDataConsentPath = '/api/v1/users/me/ai-data-consent';

function requestConsent(
  actorId: string,
  signal: AbortSignal,
  input?: { granted: boolean; policyVersion: string }
) {
  return getInternalApiClient()
    .json<CurrentUserAiDataConsent>(userAiDataConsentPath, {
      method: input ? 'PUT' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body:
        input &&
        JSON.stringify({
          ...input,
          source: 'web_settings',
          expectedActor: actorId,
        }),
    })
    .then((decision) => {
      if (decision.userId !== actorId)
        throw new Error('Consent receipt owner mismatch');
      return decision;
    });
}

export function getCurrentUserAiDataConsent(
  actorId: string,
  signal: AbortSignal
) {
  return requestConsent(actorId, signal);
}

export function updateCurrentUserAiDataConsent(
  actorId: string,
  signal: AbortSignal,
  input: { granted: boolean; policyVersion: string }
) {
  return requestConsent(actorId, signal, input);
}
