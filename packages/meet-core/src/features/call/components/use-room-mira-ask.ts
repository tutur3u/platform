'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  askMeetAssistant,
  type RoomMiraConsent,
  readRoomMiraConsent,
} from '@tuturuuu/internal-api';
import {
  createContext,
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { isCurrentAssistantWorkspace } from './assistant-workspace-picker';
import {
  type AssistantFailureNotice,
  assistantFailureNotice,
} from './chat-assistant-notice';
import { roomMiraConsentKey } from './use-room-mira';

type Scope = Parameters<typeof isCurrentAssistantWorkspace>[1];
type Ask = {
  messageId: string;
  workspace: string;
  scope: Scope;
  /** The requester's "Search the web" choice for this question. */
  search?: true;
};
const SEARCH_NOTICES = new Set<AssistantFailureNotice>([
  'search_credits_unavailable',
  'search_grounding_unavailable',
  'search_private_detail',
  'search_rate_limited',
  'search_unavailable',
  'search_withheld',
]);
type PendingAsk = {
  request: Ask;
  roomData: RoomMiraConsent | null;
  notice: AssistantFailureNotice | null;
};
const MAX_WAITING_ASKS = 16;

export function createRoomMiraAskQueue() {
  const entries = new Map<string, PendingAsk>();
  const listeners = new Set<() => void>();
  let version = 0;
  const changed = () => {
    version++;
    listeners.forEach((notify) => notify());
  };
  return {
    getVersion: () => version,
    subscribe: (notify: () => void) => {
      listeners.add(notify);
      return () => void listeners.delete(notify);
    },
    entries: () => entries.entries(),
    set: (key: string, item: PendingAsk) => {
      if (!entries.has(key) && entries.size >= MAX_WAITING_ASKS) return;
      entries.set(key, item);
      changed();
    },
    delete: (key: string) => {
      if (entries.delete(key)) changed();
    },
  };
}

export const RoomMiraAskQueue = createContext<ReturnType<
  typeof createRoomMiraAskQueue
> | null>(null);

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
    if (fallbackAutoRetried.size > 256) {
      const oldest = fallbackAutoRetried.values().next().value;
      if (oldest) fallbackAutoRetried.delete(oldest);
    }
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
  scopeRef: RefObject<
    Parameters<typeof isCurrentAssistantWorkspace>[0] & {
      allowsWorkspace?: (workspace: string) => boolean;
    }
  >;
  mounted: RefObject<boolean>;
}) {
  const queryClient = useQueryClient();
  const [thinking, setThinking] = useState(false);
  const [notice, setNotice] = useState<AssistantFailureNotice | null>(null);
  const [pendingMessageId, setPendingMessageId] = useState<string | null>(null);
  const last = useRef<Ask | null>(null);
  const nextToken = useRef(0);
  const activeToken = useRef<number | null>(null);
  const callQueue = useContext(RoomMiraAskQueue);
  const [localQueue] = useState(createRoomMiraAskQueue);
  const queue = callQueue ?? localQueue;
  useSyncExternalStore(queue.subscribe, queue.getVersion, queue.getVersion);
  const activeScope = `${meetingId}:${selfUserId ?? ''}`;
  const scopeKeyRef = useRef(activeScope);
  scopeKeyRef.current = activeScope;

  useEffect(() => {
    activeToken.current = null;
    last.current = null;
    setPendingMessageId(null);
    setNotice(null);
    setThinking(false);
  }, [activeScope]);

  const queuePrefix = `${activeScope}:`;
  const pending = [...queue.entries()].filter(([key]) =>
    key.startsWith(queuePrefix)
  );
  const ask = async (next: Ask, afterEnable = false) => {
    if (activeToken.current !== null) return;
    const token = ++nextToken.current;
    activeToken.current = token;
    const requestScope = scopeKeyRef.current;
    last.current = next;
    setPendingMessageId(next.messageId);
    setNotice(null);
    setThinking(true);
    try {
      const current = scopeRef.current;
      const scope = afterEnable
        ? {
            ...current,
            value: next.workspace,
            allowed: !!current.allowsWorkspace?.(next.workspace),
          }
        : current;
      if (!isCurrentAssistantWorkspace(scope, next.scope))
        throw new Error('Assistant workspace choice changed');
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const workspace =
        next.workspace === 'personal' ? undefined : next.workspace;
      const result = await (next.search
        ? askMeetAssistant(
            meetingId,
            next.messageId,
            timezone,
            workspace,
            undefined,
            true
          )
        : askMeetAssistant(meetingId, next.messageId, timezone, workspace));
      if (
        activeToken.current === token &&
        scopeKeyRef.current === requestScope
      ) {
        queue.delete(queuePrefix + next.messageId);
        last.current = null;
        if (mounted.current) {
          setPendingMessageId(null);
          const searchIssue = result?.notices?.find((item) =>
            SEARCH_NOTICES.has(item as AssistantFailureNotice)
          );
          if (searchIssue) setNotice(searchIssue as AssistantFailureNotice);
        }
      }
    } catch (error) {
      if (
        activeToken.current === token &&
        scopeKeyRef.current === requestScope
      ) {
        const failure = assistantFailureNotice(error);
        const key = queuePrefix + next.messageId;
        if (
          !hasAutoRetried(meetingId, selfUserId, next.messageId) &&
          isMiraEnableBlocker(failure)
        ) {
          queue.set(key, {
            request: next,
            notice: failure,
            roomData:
              queryClient.getQueryData<RoomMiraConsent | null>(
                roomMiraConsentKey(meetingId)
              ) ?? null,
          });
        } else {
          queue.delete(key);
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

  const waitingForMira = pending.length > 0;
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
  const retryAfterEnable = () => {
    if (activeToken.current !== null || roomMira.isFetching) return;
    const cached = queryClient.getQueryData<RoomMiraConsent | null>(
      roomMiraConsentKey(meetingId)
    );
    if (!isRoomMiraReady(cached)) return;
    const current = scopeRef.current;
    for (const [key, item] of pending) {
      const { request } = item;
      if (
        cached === item.roomData ||
        !current?.allowsWorkspace?.(request.workspace) ||
        !isCurrentAssistantWorkspace(
          { ...current, value: request.workspace, allowed: true },
          request.scope
        )
      )
        continue;
      queue.delete(key);
      if (hasAutoRetried(meetingId, selfUserId, request.messageId)) continue;
      markAutoRetried(meetingId, selfUserId, request.messageId);
      void askRef.current(request, true);
      return;
    }
  };
  // The workspace picker may finish loading after Mira or the panel.
  useEffect(() => {
    if (!thinking && waitingForMira) retryAfterEnable();
  });

  const retry = () => {
    if (activeToken.current !== null) return;
    if (last.current) void ask(last.current);
    else {
      const request = pending.at(-1)?.[1].request;
      if (request) void ask(request, true);
    }
  };

  return {
    thinking,
    notice: notice ?? (!thinking ? (pending.at(-1)?.[1].notice ?? null) : null),
    hasPendingAsk: Boolean(pendingMessageId) || waitingForMira,
    ask,
    retry,
    retryAfterEnable,
  };
}
