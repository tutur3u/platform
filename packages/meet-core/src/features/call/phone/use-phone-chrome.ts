'use client';

import { useSyncExternalStore } from 'react';
import { useMeetCallUx } from '../prejoin/use-meet-call-ux';

const PHONE_QUERY = '(max-width: 639px)';
const NARROW_PHONE_QUERY = '(max-width: 379px)';

function subscribe(queryText: string) {
  return (onChange: () => void) => {
    const query = window.matchMedia?.(queryText);
    query?.addEventListener('change', onChange);
    return () => query?.removeEventListener('change', onChange);
  };
}

const subscribePhone = subscribe(PHONE_QUERY);
const subscribeNarrowPhone = subscribe(NARROW_PHONE_QUERY);

const readPhone = () => window.matchMedia?.(PHONE_QUERY).matches ?? false;
const readNarrowPhone = () =>
  window.matchMedia?.(NARROW_PHONE_QUERY).matches ?? false;

/** True below the `sm` breakpoint. */
export function usePhoneViewport() {
  return useSyncExternalStore(subscribePhone, readPhone, () => false);
}

/** True on ultra-narrow viewports (e.g. 320px) where secondary header actions move into More. */
export function useNarrowPhoneViewport() {
  return useSyncExternalStore(
    subscribeNarrowPhone,
    readNarrowPhone,
    () => false
  );
}

/**
 * True when the phone in-room layout applies: the redesigned flow is on and
 * the viewport is a phone. Everything the phone layout changes is local
 * presentation; none of it enters the synced stage layout.
 */
export function usePhoneChrome() {
  const enabled = useMeetCallUx();
  const phone = usePhoneViewport();
  return enabled && phone;
}
