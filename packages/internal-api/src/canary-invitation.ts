import { getInternalApiClient, type InternalApiClientOptions } from './client';

/** Answers the signed-in person's own invitation to desktop Canary. */
export function answerCanaryInvitation(
  payload: { action: 'accept' | 'leave'; id: string },
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ outcome: 'accepted' | 'left' }>(
    '/api/v1/desktop/canary-invitation',
    {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
    }
  );
}
