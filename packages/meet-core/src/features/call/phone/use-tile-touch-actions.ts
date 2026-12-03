'use client';

import { useSyncExternalStore } from 'react';
import { useMeetCallUx } from '../prejoin/use-meet-call-ux';
import { usePhoneChrome } from './use-phone-chrome';

const NO_HOVER_QUERY = '(hover: none)';

function subscribe(onChange: () => void) {
  const query = window.matchMedia?.(NO_HOVER_QUERY);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
}

const read = () => window.matchMedia?.(NO_HOVER_QUERY).matches ?? false;

/**
 * True when a tile's actions show on a tap and use 44px targets: the phone
 * layout, or any screen without hover, such as a phone turned landscape or a
 * tablet. Without it, hover-less screens would keep every tile's actions over
 * its video.
 */
export function useTileTouchActions() {
  const phone = usePhoneChrome();
  const enabled = useMeetCallUx();
  const noHover = useSyncExternalStore(subscribe, read, () => false);
  return phone || (enabled && noHover);
}
