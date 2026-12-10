'use client';

import { Turnstile } from '@marsidev/react-turnstile';
import {
  resolveTurnstileClientState,
  SAFARI_SAFE_TURNSTILE_OPTIONS,
} from '@tuturuuu/cloudflare/turnstile/client';

/**
 * The step-up check for a realtime join refused with
 * `ABUSE_CHALLENGE_REQUIRED`. It renders the shared Turnstile widget and hands
 * the solved token to the caller, which retries the join once with it.
 * Renders nothing when Turnstile is not configured for this app, so the
 * caller's plain Retry stays the only action.
 */
export function RealtimeVerificationChallenge({
  onToken,
  onError,
}: {
  onToken: (token: string) => void;
  onError?: () => void;
}) {
  const turnstile = resolveTurnstileClientState({
    requireInDevWhenConfigured: true,
  });
  if (!turnstile.canRenderWidget || !turnstile.siteKey) return null;
  return (
    <Turnstile
      options={{
        ...SAFARI_SAFE_TURNSTILE_OPTIONS,
        size: 'flexible',
      }}
      siteKey={turnstile.siteKey}
      onSuccess={onToken}
      onError={onError}
    />
  );
}

/** True when this app can show the verification widget. */
export function canRenderRealtimeVerification() {
  const turnstile = resolveTurnstileClientState({
    requireInDevWhenConfigured: true,
  });
  return turnstile.canRenderWidget && Boolean(turnstile.siteKey);
}
