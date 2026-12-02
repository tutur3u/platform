'use client';

import type { MeetMediaState } from '@tuturuuu/realtime/meet';
import { type RefObject, useCallback, useRef } from 'react';
import { BOARD_ACTIVITY } from '../stage-layout/activity-ids';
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
 * same message. The room clears the board when focus leaves it, so focusing
 * the board again sends the open board's claim with it.
 */
export function usePresencePublisher(
  signalingRef: RefObject<MeetSignaling | null>,
  mediaRef: RefObject<MeetMediaState>
) {
  const boardClaim = useRef<string | null>(null);
  return useCallback(
    (update: ActivityPresenceUpdate) => {
      if (update.activeBoardClaim !== undefined)
        boardClaim.current = update.activeBoardClaim;
      const refocused =
        update.activeActivityId === BOARD_ACTIVITY &&
        update.activeBoardClaim === undefined &&
        boardClaim.current;
      signalingRef.current?.send({
        media: mediaRef.current,
        ...update,
        ...(refocused ? { activeBoardClaim: boardClaim.current } : {}),
        type: 'presence.update',
      });
    },
    [signalingRef, mediaRef]
  );
}
