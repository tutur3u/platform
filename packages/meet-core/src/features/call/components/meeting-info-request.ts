'use client';

import { useEffect, useRef } from 'react';
import { isShown } from './more-focus';

const listeners = new Set<() => void>();

/** Opens the call's Meeting info dialog from anywhere in the call, such as More. */
export function requestMeetingInfo() {
  for (const listener of listeners) listener();
}

/** Subscribes the Meeting info dialog to `requestMeetingInfo`. */
export function useMeetingInfoRequest(open: () => void) {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const listener = () => latest.current();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
}

/** Whether the status cluster shows its own Meeting info button right now. */
export function readMeetingInfoInBar() {
  const button = document.querySelector<HTMLElement>(
    '[data-slot="meeting-info-trigger"]'
  );
  return !!button && isShown(button);
}

/** The button comes and goes with the width, after the cluster has laid out. */
export function subscribeMeetingInfoInBar(onChange: () => void) {
  let frame = 0;
  const later = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(onChange);
  };
  const cluster = document.querySelector('[data-slot="call-status-optional"]');
  const clipping = new MutationObserver(onChange);
  if (cluster)
    clipping.observe(cluster, {
      attributes: true,
      attributeFilter: ['inert'],
      subtree: true,
    });
  window.addEventListener('resize', later);
  return () => {
    cancelAnimationFrame(frame);
    clipping.disconnect();
    window.removeEventListener('resize', later);
  };
}
