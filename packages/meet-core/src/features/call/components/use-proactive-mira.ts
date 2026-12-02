'use client';

import { useMutation } from '@tanstack/react-query';
import {
  askMeetAssistantProactively,
  InternalApiError,
} from '@tuturuuu/internal-api';
import { isLikelyMeetQuestion } from '@tuturuuu/realtime/meet';
import { useEffect, useRef } from 'react';
import type { CallChatMessage } from '../lib/call-state';
import { useRoomMiraConsent } from './use-room-mira';

/** A question older than this when it reaches the device is left alone. */
const FRESH_MS = 60_000;
/** A room refusal (off, consent, budget) pauses tries this long. */
const PAUSE_MS = 5 * 60_000;

/**
 * Sends this person's own unmentioned chat questions to room Mira as soon as
 * they land, while the room allows proactive answers and this person's room
 * Mira choice is on. The room checks the question, budget and consent again;
 * Mira answers only when she is confident, otherwise nothing is posted.
 */
export function useProactiveMira({
  meetingId,
  chat,
  selfUserId,
  accountId,
  roomEnabled,
}: {
  meetingId: string;
  chat: readonly CallChatMessage[];
  selfUserId: string | null;
  accountId: string;
  roomEnabled: boolean;
}) {
  const consent = useRoomMiraConsent(meetingId, roomEnabled);
  const ready =
    roomEnabled && consent.data?.available === true && consent.data.ready;
  const seen = useRef<Set<string> | null>(null);
  const stopped = useRef(false);
  const pausedUntil = useRef(0);
  const ask = useMutation({
    mutationFn: (messageId: string) =>
      askMeetAssistantProactively(
        meetingId,
        messageId,
        Intl.DateTimeFormat().resolvedOptions().timeZone
      ),
    onError: (error) => {
      if (!(error instanceof InternalApiError)) return;
      // A deployment or account refusal stops tries for the call; a room
      // refusal or a spent room budget pauses them.
      if ([401, 403].includes(error.status)) stopped.current = true;
      if ([409, 429].includes(error.status))
        pausedUntil.current = Date.now() + PAUSE_MS;
    },
  });
  const { mutate } = ask;
  useEffect(() => {
    // History present on first render is never answered.
    if (!seen.current) {
      seen.current = new Set(chat.map(({ id }) => id));
      return;
    }
    // Wait until initial consent state resolves so early questions are not
    // permanently discarded before room readiness is known.
    if (roomEnabled && consent.data === undefined) return;
    const known = seen.current;
    for (const message of chat) {
      if (known.has(message.id)) continue;
      known.add(message.id);
      if (
        !ready ||
        stopped.current ||
        Date.now() < pausedUntil.current ||
        message.replayed ||
        message.assistant ||
        message.notice ||
        !(message.userId === selfUserId || message.accountId === accountId) ||
        Date.now() - Date.parse(message.createdAt) > FRESH_MS ||
        !isLikelyMeetQuestion(message.body)
      )
        continue;
      mutate(message.id);
    }
  }, [chat, consent.data, ready, roomEnabled, selfUserId, accountId, mutate]);
}
