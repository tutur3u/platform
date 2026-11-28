import { getInternalApiClient } from './client';

interface CurrentUserAiDataConsent {
  granted: boolean;
  policyVersion: string | null;
}

const userAiDataConsentPath = '/api/v1/users/me/ai-data-consent';

export function getCurrentUserAiDataConsent() {
  return getInternalApiClient().json<CurrentUserAiDataConsent>(
    userAiDataConsentPath,
    { cache: 'no-store' }
  );
}

export function updateCurrentUserAiDataConsent(input: {
  granted: boolean;
  policyVersion: string;
}) {
  return getInternalApiClient().json<CurrentUserAiDataConsent>(
    userAiDataConsentPath,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, source: 'web_settings' }),
    }
  );
}
