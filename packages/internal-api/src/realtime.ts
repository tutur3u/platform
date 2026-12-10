import {
  CloudflareRealtimeClient,
  describeRealtimeJoinFailure,
  isRealtimeChallengeError,
  type RealtimeIdentity,
  type RealtimeJoin,
} from '@tuturuuu/realtime/channels';
import { getInternalApiClient, type InternalApiClientOptions } from './client';
export function createRealtimeClient(options?: InternalApiClientOptions) {
  const api = getInternalApiClient(options);
  return new CloudflareRealtimeClient(
    (topic, turnstileToken, signal) =>
      api.json<RealtimeJoin>('/api/v1/realtime/channels', {
        method: 'POST',
        // Aborted at the join deadline or when the channel is torn down.
        signal,
        headers: {
          'Content-Type': 'application/json',
          // A solved step-up challenge answers ABUSE_CHALLENGE_REQUIRED.
          ...(turnstileToken
            ? { 'x-tuturuuu-turnstile-token': turnstileToken }
            : {}),
        },
        body: JSON.stringify({ topic }),
      }),
    () => api.json<RealtimeIdentity>('/api/v1/realtime/session')
  );
}
export type {
  RealtimeJoinFailure,
  RealtimeJoinFailureKind,
  ChannelOptions,
  RealtimeChannel,
  RealtimeIdentity,
  RealtimePresenceState,
} from '@tuturuuu/realtime/channels';
export {
  BOUNDED_RECONNECT,
  resetRealtimeChallengeGate,
} from '@tuturuuu/realtime/channels';
export {
  createRealtimeClient as createClient,
  describeRealtimeJoinFailure,
  isRealtimeChallengeError,
};
