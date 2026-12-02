'use client';

import type { MeetMediaState } from '@tuturuuu/realtime/meet';
import { type RefObject, useCallback } from 'react';
import type { MeetSignaling } from '../lib/signaling';

/** Presence fields to publish; `null` clears one, an absent field keeps it. */
export interface ActivityPresenceUpdate {
  activeActivityId?: string | null;
  followingUserId?: string | null;
  activeBoardClaim?: string | null;
}

/**
 * Publishes this participant's focused activity, follow target and open board
 * over the room's presence channel, keeping the current media state in the
 * same message.
 */
export function usePresencePublisher(
  signalingRef: RefObject<MeetSignaling | null>,
  mediaRef: RefObject<MeetMediaState>
) {
  return useCallback(
    (update: ActivityPresenceUpdate) => {
      signalingRef.current?.send({
        media: mediaRef.current,
        ...update,
        type: 'presence.update',
      });
    },
    [signalingRef, mediaRef]
  );
}
