'use client';

import { type RefObject, useEffect, useSyncExternalStore } from 'react';

type Jump = { meetingId: string; messageId: string };
let pending: Jump | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function requestRoomChatJump(meetingId: string, messageId: string) {
  pending = { meetingId, messageId };
  for (const listener of listeners) listener();
}

export function useRoomChatScroll(
  meetingId: string,
  newest: string,
  bottom: RefObject<HTMLElement | null>
) {
  const jump = useSyncExternalStore(
    subscribe,
    () => pending,
    () => null
  );
  useEffect(() => {
    bottom.current?.scrollIntoView?.({
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        ? 'instant'
        : 'smooth',
    });
  }, [bottom, newest]);
  useEffect(() => {
    if (!jump || jump.meetingId !== meetingId) return;
    if (pending === jump) pending = null;
    document
      .getElementById(roomChatMessageElementId(meetingId, jump.messageId))
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [jump, meetingId]);
}

export function roomChatMessageElementId(meetingId: string, messageId: string) {
  return `meet-chat-${meetingId}-${messageId}`;
}
