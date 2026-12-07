'use client';

import { useMutation } from '@tanstack/react-query';
import {
  askMeetAssistantProactively,
  InternalApiError,
} from '@tuturuuu/internal-api';
import {
  effectiveProactiveSettings,
  isLikelyMeetQuestion,
  type MeetProactiveSettings,
} from '@tuturuuu/realtime/meet';
import { useEffect, useRef } from 'react';
import type { CallChatMessage } from '../lib/call-state';
import { setProactivePending } from '../lib/proactive-pending';
import { useScenarioGuardrails } from '../scenario-room/scenario-room-context';
import { useRoomMiraConsent } from './use-room-mira';

/** A question older than this when it reaches the device is left alone. */
const FRESH_MS = 60_000;
/** A room refusal (off, consent, budget) pauses tries this long. */
const PAUSE_MS = 5 * 60_000;
/** Margin after the room's wait, so the room's clock has passed it too. */
const WAIT_MARGIN_MS = 300;

/** Whether another person posted after the question. */
function answeredByPerson(
  chat: readonly CallChatMessage[],
  question: CallChatMessage
) {
  const index = chat.findIndex(({ id }) => id === question.id);
  const asker = question.accountId ?? question.userId;
  return chat
    .slice(index + 1)
    .some(
      (message) =>
        !message.assistant &&
        !message.notice &&
        !message.replayed &&
        (message.accountId ?? message.userId) !== asker
    );
}

/**
 * Sends this person's own unmentioned chat questions to room Mira as soon as
 * they land, or after the room's wait when nobody else replied, while the
 * room allows proactive answers and this person's room Mira choice is on.
 * The room checks the question, wait, audience, budget and consent again;
 * Mira answers only when she is confident, otherwise nothing is posted.
 * While a request is open, the chat shows that Mira is answering.
 */
export function useProactiveMira({
  meetingId,
  chat,
  selfUserId,
  accountId,
  roomEnabled,
  settings,
}: {
  meetingId: string;
  chat: readonly CallChatMessage[];
  selfUserId: string | null;
  accountId: string;
  roomEnabled: boolean;
  settings?: MeetProactiveSettings;
}) {
  const proactive = effectiveProactiveSettings(settings);
  // Scenario rooms refuse proactive turns (MIRA_PROACTIVE_DISABLED).
  const scenario = useScenarioGuardrails();
  const enabled =
    !scenario &&
    roomEnabled &&
    proactive.miraProactive &&
    proactive.miraProactiveTyped;
  const delayMs = proactive.miraProactiveDelay * 1000;
  const consent = useRoomMiraConsent(meetingId, enabled);
  const ready =
    enabled && consent.data?.available === true && consent.data.ready;
  const seen = useRef<Set<string> | null>(null);
  const stopped = useRef(false);
  const pausedUntil = useRef(0);
  const latestChat = useRef(chat);
  latestChat.current = chat;
  const waits = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const ask = useMutation({
    mutationFn: (messageId: string) =>
      askMeetAssistantProactively(
        meetingId,
        messageId,
        Intl.DateTimeFormat().resolvedOptions().timeZone
      ),
    onMutate: (messageId) => setProactivePending(meetingId, messageId, true),
    onSettled: (_data, _error, messageId) =>
      setProactivePending(meetingId, messageId, false),
    onError: (error) => {
      if (!(error instanceof InternalApiError)) return;
      // A deployment or account refusal stops tries for the call; a room
      // refusal or a spent room budget pauses them. A person replying first
      // (410) or an early send (425) concerns that question only.
      if ([401, 403].includes(error.status)) stopped.current = true;
      if ([409, 429].includes(error.status))
        pausedUntil.current = Date.now() + PAUSE_MS;
    },
  });
  const { mutate } = ask;
  useEffect(() => {
    const pending = waits.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    };
  }, []);
  useEffect(() => {
    // History present on first render is never answered.
    if (!seen.current) {
      seen.current = new Set(chat.map(({ id }) => id));
      return;
    }
    // Wait until initial consent state resolves so early questions are not
    // permanently discarded before room readiness is known.
    if (enabled && consent.data === undefined) return;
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
      if (delayMs <= 0) {
        mutate(message.id);
        continue;
      }
      const wait =
        Date.parse(message.createdAt) + delayMs + WAIT_MARGIN_MS - Date.now();
      waits.current.set(
        message.id,
        setTimeout(
          () => {
            waits.current.delete(message.id);
            if (
              stopped.current ||
              Date.now() < pausedUntil.current ||
              answeredByPerson(latestChat.current, message)
            )
              return;
            mutate(message.id);
          },
          Math.max(0, wait)
        )
      );
    }
  }, [
    chat,
    consent.data,
    ready,
    enabled,
    delayMs,
    selfUserId,
    accountId,
    mutate,
  ]);
}
