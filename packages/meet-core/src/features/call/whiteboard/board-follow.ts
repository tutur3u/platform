'use client';

import type { MeetWhiteboardLink } from '@tuturuuu/internal-api/meet-whiteboard';
import {
  liveMeetBoardKey,
  type MeetRealtimePresence,
} from '@tuturuuu/realtime/meet';
import { useEffect, useRef, useState } from 'react';
import { BOARD_ACTIVITY } from '../stage-layout/activity-ids';

type BoardPresence = Pick<
  MeetRealtimePresence,
  | 'userId'
  | 'role'
  | 'roomAdmin'
  | 'canManageParticipants'
  | 'activeActivityId'
  | 'activeBoardKey'
  | 'activeBoardExpiresAt'
>;

/**
 * The board key someone opening the whiteboard follows first: the one the
 * host has open, else a room admin's or co-host's, else the board most others
 * have open. The room sets every role in presence and accepts a board key
 * only with a claim the Meet API signed, so nobody can claim to lead or to be
 * on a board they never joined. A key whose claim has lapsed names no board.
 */
export function leadBoardKey(
  people: Readonly<Record<string, BoardPresence>>,
  selfUserId: string | null | undefined,
  nowSeconds = Math.floor(Date.now() / 1000)
): string | null {
  const onBoard = Object.values(people).flatMap((person) => {
    const key = liveMeetBoardKey(person, nowSeconds);
    return person.userId !== selfUserId &&
      person.activeActivityId === BOARD_ACTIVITY &&
      key
      ? [{ ...person, key }]
      : [];
  });
  const lead =
    onBoard.find((person) => person.role === 'host') ??
    onBoard.find((person) => person.roomAdmin || person.canManageParticipants);
  if (lead) return lead.key;
  const counts = new Map<string, number>();
  let best: string | null = null;
  for (const { key } of onBoard) {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (!best || count > (counts.get(best) ?? 0)) best = key;
  }
  return best;
}

/**
 * The listed board a presence key stands for. The Meet API sends keys only
 * with boards this person may open; anything but exactly one match is
 * ignored, so a key never opens the wrong board.
 */
export function boardForKey(
  links: readonly Pick<MeetWhiteboardLink, 'boardId' | 'presenceKey'>[],
  key: string | null
): string | null {
  if (!key) return null;
  const matches = links.filter((link) => link.presenceKey === key);
  return matches.length === 1 ? (matches[0]?.boardId ?? null) : null;
}

/** How a board pane follows the room's lead and tells the room its board. */
export interface BoardFollow {
  /** The key of the board the room's lead has open now; see `leadBoardKey`. */
  leadBoardKey: string | null;
  /** Publishes the signed claim for the joined board, or `null` for none. */
  publish: (claim: string | null) => void;
  /** Presence reaches the room only while the call is connected. */
  connected: boolean;
}

/**
 * The lead's board key when this pane opened. It is read once, so the lead
 * moving to another board later never pulls this person away from theirs.
 */
export function useStartBoardKey(follow: BoardFollow | undefined) {
  const [startKey] = useState(() => follow?.leadBoardKey ?? null);
  return startKey;
}

/**
 * Publishes the joined board's claim while the call is connected, again after
 * a reconnect or a ticket renewal, and clears it when the board closes.
 */
export function usePublishBoard(
  follow: BoardFollow | undefined,
  claim: string | null
) {
  const publish = useRef(follow?.publish);
  publish.current = follow?.publish;
  const connected = follow?.connected ?? false;
  useEffect(() => {
    if (connected) publish.current?.(claim);
  }, [connected, claim]);
  useEffect(() => {
    const current = publish;
    return () => current.current?.(null);
  }, []);
}
