'use client';

import { Turnstile } from '@marsidev/react-turnstile';
import {
  resolveTurnstileClientState,
  SAFARI_SAFE_TURNSTILE_OPTIONS,
} from '@tuturuuu/cloudflare/turnstile/client';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

/** How long the check may take to load before the page offers Reload. */
export const REALTIME_VERIFICATION_LOAD_MS = 20_000;

/**
 * Whether the check failed on this page: its script did not load, the browser
 * is unsupported, the widget reported an error, or it never loaded. Every
 * surface that offers the check reads this, so they all switch to Reload
 * together. Only a page reload clears it.
 */
let verificationFailed = false;
const listeners = new Set<() => void>();

function markVerificationFailed() {
  if (verificationFailed) return;
  verificationFailed = true;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The step-up check for a realtime join refused with
 * `ABUSE_CHALLENGE_REQUIRED`. It renders the shared Turnstile widget and hands
 * the solved token to the caller, which retries the join once with it.
 * Renders nothing when Turnstile is not configured for this app; callers read
 * `useRealtimeVerificationAvailable()` to offer Reload instead.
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
  const renderable = turnstile.canRenderWidget && !!turnstile.siteKey;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const deadlineRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fail = useCallback(() => {
    if (deadlineRef.current) clearTimeout(deadlineRef.current);
    deadlineRef.current = null;
    markVerificationFailed();
    onErrorRef.current?.();
  }, []);
  useEffect(() => {
    if (!renderable) return;
    deadlineRef.current = setTimeout(fail, REALTIME_VERIFICATION_LOAD_MS);
    return () => {
      if (deadlineRef.current) clearTimeout(deadlineRef.current);
      deadlineRef.current = null;
    };
  }, [renderable, fail]);
  if (!renderable || !turnstile.siteKey) return null;
  return (
    <Turnstile
      options={{
        ...SAFARI_SAFE_TURNSTILE_OPTIONS,
        size: 'flexible',
      }}
      // The script itself can fail (blocked, offline): the widget's own
      // error callback never runs then.
      scriptOptions={{ onError: fail }}
      siteKey={turnstile.siteKey}
      onWidgetLoad={() => {
        if (deadlineRef.current) clearTimeout(deadlineRef.current);
        deadlineRef.current = null;
      }}
      onSuccess={onToken}
      onError={fail}
      onUnsupported={fail}
    />
  );
}

/** True when this app is configured to show the verification widget. */
export function canRenderRealtimeVerification() {
  const turnstile = resolveTurnstileClientState({
    requireInDevWhenConfigured: true,
  });
  return turnstile.canRenderWidget && Boolean(turnstile.siteKey);
}

/**
 * True while the check can be offered here: configured, and it has not
 * failed on this page.
 */
export function useRealtimeVerificationAvailable() {
  const failed = useSyncExternalStore(
    subscribe,
    () => verificationFailed,
    () => false
  );
  return !failed && canRenderRealtimeVerification();
}

/** Test helper: forget a failure recorded on this page. */
export function resetRealtimeVerificationAvailability() {
  verificationFailed = false;
  for (const listener of listeners) listener();
}
