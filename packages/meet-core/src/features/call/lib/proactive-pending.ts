import { useSyncExternalStore } from 'react';

/**
 * Questions this device has asked room Mira to answer and is still waiting
 * on, per meeting, so the chat can show that an answer is on its way.
 */
const pending = new Map<string, ReadonlySet<string>>();
const listeners = new Set<() => void>();
const EMPTY: ReadonlySet<string> = new Set();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setProactivePending(
  meetingId: string,
  messageId: string,
  waiting: boolean
) {
  const current = pending.get(meetingId) ?? EMPTY;
  if (current.has(messageId) === waiting) return;
  const next = new Set(current);
  if (waiting) next.add(messageId);
  else next.delete(messageId);
  if (next.size) pending.set(meetingId, next);
  else pending.delete(meetingId);
  for (const listener of listeners) listener();
}

/** Whether this device is waiting on Mira's answer to the message. */
export function useProactivePending(meetingId: string, messageId: string) {
  return useSyncExternalStore(
    subscribe,
    () => (pending.get(meetingId) ?? EMPTY).has(messageId),
    () => false
  );
}
