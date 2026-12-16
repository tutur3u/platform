'use client';

import { useEffect, useRef } from 'react';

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
