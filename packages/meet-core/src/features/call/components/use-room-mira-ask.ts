'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  askMeetAssistant,
  type RoomMiraConsent,
  readRoomMiraConsent,
} from '@tuturuuu/internal-api';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { isCurrentAssistantWorkspace } from './assistant-workspace-picker';
import {
  type AssistantFailureNotice,
  assistantFailureNotice,
} from './chat-assistant-notice';
import { roomMiraConsentKey } from './use-room-mira';

type Scope = Parameters<typeof isCurrentAssistantWorkspace>[1];
type Ask = { messageId: string; workspace: string; scope: Scope };

const fallbackAutoRetried = new Set<string>();
const autoRetryStorageKey = (
  meetingId: string,
  selfUserId: string | null,
  messageId: string
) => `meet-mira-auto-rerun:${meetingId}:${selfUserId ?? ''}:${messageId}`;

function hasAutoRetried(
  meetingId: string,
  selfUserId: string | null,
  messageId: string
) {
  const key = autoRetryStorageKey(meetingId, selfUserId, messageId);
  try {
    return window.sessionStorage.getItem(key) === '1';
  } catch {
    return fallbackAutoRetried.has(key);
  }
}

function markAutoRetried(
  meetingId: string,
  selfUserId: string | null,
  messageId: string
) {
  const key = autoRetryStorageKey(meetingId, selfUserId, messageId);
  try {
    window.sessionStorage.setItem(key, '1');
  } catch {
    fallbackAutoRetried.add(key);
  }
}

function isMiraEnableBlocker(notice: AssistantFailureNotice | null) {
  if (notice === 'consent_pending') return true;
  if (!notice || typeof notice !== 'object') return false;
  return (
    notice.refusal.code === 'terms_required' ||
    notice.refusal.code === 'owner_must_enable' ||
    notice.refusal.code === 'consent_required'
  );
}

function isRoomMiraReady(data: RoomMiraConsent | null | undefined) {
  return Boolean(
    data?.available === true &&
    data.acceptance &&
    data.choice === 'on' &&
    !data.pausing
  );
}

/**
 * Asks room @mira about a sent chat message and keeps its refusal. When Mira
 * was off for the workspace or room consent, turning Mira on re-POSTs the
 * refused message once (keyed by message id). Explicit Retry always re-POSTs
 * the same message id and surfaces any new failure.
 */
export function useRoomMiraAsk({
  meetingId,
  selfUserId,
  scopeRef,
  mounted,
}: {
  meetingId: string;
  selfUserId: string | null;
  scopeRef: RefObject<Parameters<typeof isCurrentAssistantWorkspace>[0]>;
  mounted: RefObject<boolean>;
}) {
  const queryClient = useQueryClient();
  const [thinking, setThinking] = useState(false);
  const [notice, setNotice] = useState<AssistantFailureNotice | null>(null);
  const [pendingMessageId, setPendingMessageId] = useState<string | null>(null);
  const last = useRef<Ask | null>(null);
  const nextToken = useRef(0);
  const activeToken = useRef<number | null>(null);
  const staleRoomData = useRef<RoomMiraConsent | null | undefined>(undefined);
  const activeScope = `${meetingId}:${selfUserId ?? ''}`;
  const scopeKeyRef = useRef(activeScope);
  scopeKeyRef.current = activeScope;

  useEffect(() => {
    activeToken.current = null;
    last.current = null;
    staleRoomData.current = undefined;
    setPendingMessageId(null);
    setNotice(null);
    setThinking(false);
  }, [activeScope]);

  const ask = async (next: Ask) => {
    if (activeToken.current !== null) return;
    const token = ++nextToken.current;
    activeToken.current = token;
    const requestScope = scopeKeyRef.current;
    last.current = next;
    staleRoomData.current = undefined;
    setPendingMessageId(next.messageId);
    setNotice(null);
    setThinking(true);
    try {
      if (!isCurrentAssistantWorkspace(scopeRef.current, next.scope))
        throw new Error('Assistant workspace choice changed');
      const result = await askMeetAssistant(
        meetingId,
        next.messageId,
        Intl.DateTimeFormat().resolvedOptions().timeZone,
        next.workspace === 'personal' ? undefined : next.workspace
      );
      if (
        activeToken.current === token &&
        scopeKeyRef.current === requestScope
      ) {
        last.current = null;
        staleRoomData.current = undefined;
        if (mounted.current) {
          setPendingMessageId(null);
          const searchIssue = result?.notices?.find(
            (item) =>
              item === 'search_credits_unavailable' ||
              item === 'search_grounding_unavailable'
          );
          if (searchIssue) setNotice(searchIssue);
        }
      }
    } catch (error) {
      if (
        activeToken.current === token &&
        scopeKeyRef.current === requestScope
      ) {
        const failure = assistantFailureNotice(error);
        if (isMiraEnableBlocker(failure)) {
          staleRoomData.current =
            queryClient.getQueryData<RoomMiraConsent | null>(
              roomMiraConsentKey(meetingId)
            ) ?? null;
        } else {
          staleRoomData.current = undefined;
        }
        if (mounted.current) setNotice(failure);
      }
      void queryClient.invalidateQueries({
        queryKey: roomMiraConsentKey(meetingId),
      });
    } finally {
      await queryClient.invalidateQueries({
        queryKey: ['meet-assistant-reviews', meetingId, selfUserId],
      });
      if (activeToken.current === token) {
        activeToken.current = null;
        if (mounted.current && scopeKeyRef.current === requestScope)
          setThinking(false);
      }
    }
  };
  const askRef = useRef(ask);
  askRef.current = ask;

  const waitingForMira =
    Boolean(pendingMessageId) && isMiraEnableBlocker(notice);
  const roomMira = useQuery<RoomMiraConsent | null>({
    queryKey: roomMiraConsentKey(meetingId),
    queryFn: async () => {
      try {
        return await readRoomMiraConsent(meetingId);
      } catch {
        return null;
      }
    },
    enabled: Boolean(selfUserId) && waitingForMira,
    refetchInterval: (current) =>
      isRoomMiraReady(current.state.data) ? false : 3000,
    retry: false,
  });
  if (
    staleRoomData.current !== undefined &&
    roomMira.data !== staleRoomData.current
  )
    staleRoomData.current = undefined;
  const isStale =
    staleRoomData.current !== undefined &&
    roomMira.data === staleRoomData.current;
  const miraReady =
    !isStale && !roomMira.isFetching && isRoomMiraReady(roomMira.data);

  useEffect(() => {
    if (
      !waitingForMira ||
      !miraReady ||
      thinking ||
      activeToken.current !== null
    )
      return;
    const pending = last.current;
    if (!pending || hasAutoRetried(meetingId, selfUserId, pending.messageId))
      return;
    markAutoRetried(meetingId, selfUserId, pending.messageId);
    void askRef.current(pending);
  }, [waitingForMira, miraReady, thinking, meetingId, selfUserId]);

  const retryAfterEnable = () => {
    const pending = last.current;
    if (!pending || activeToken.current !== null) return;
    if (hasAutoRetried(meetingId, selfUserId, pending.messageId)) return;
    const cached = queryClient.getQueryData<RoomMiraConsent | null>(
      roomMiraConsentKey(meetingId)
    );
    const stale =
      staleRoomData.current !== undefined && cached === staleRoomData.current;
    // Defer until room consent settles as fresh and ready (choice === 'on').
    if (!isRoomMiraReady(cached) || stale || roomMira.isFetching) return;
    markAutoRetried(meetingId, selfUserId, pending.messageId);
    void ask(pending);
  };

  const retry = () => {
    if (last.current && activeToken.current === null) void ask(last.current);
  };

  return {
    thinking,
    notice,
    hasPendingAsk: Boolean(pendingMessageId),
    ask,
    retry,
    retryAfterEnable,
  };
}
