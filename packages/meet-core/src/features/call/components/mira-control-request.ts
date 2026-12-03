'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';

/**
 * Lets another call surface open the room Mira control, which shows the room
 * notice and the person's own "Mira for me" switch. The switch records the
 * choice under the notice it shows, so a surface that needs the person's own
 * Mira on (such as starting the transcript) opens the control instead of
 * recording a choice itself.
 */
type Host = { meetingId: string; open: () => void };

const hosts = new Set<Host>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const hostFor = (meetingId: string) =>
  [...hosts].find((host) => host.meetingId === meetingId);

/** Registers the meeting's Mira control while it is mounted. */
export function useMiraControlHost(meetingId: string, open: () => void) {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const host: Host = { meetingId, open: () => latest.current() };
    hosts.add(host);
    notify();
    return () => {
      hosts.delete(host);
      notify();
    };
  }, [meetingId]);
}

/** Opens the meeting's Mira control, or null where none is mounted. */
export function useMiraControlOpener(meetingId: string) {
  const mounted = useSyncExternalStore(
    subscribe,
    () => !!hostFor(meetingId),
    () => false
  );
  if (!mounted) return null;
  return () => hostFor(meetingId)?.open();
}
