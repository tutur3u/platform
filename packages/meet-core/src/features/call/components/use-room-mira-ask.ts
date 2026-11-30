'use client';

import { useQueryClient } from '@tanstack/react-query';
import { askMeetAssistant } from '@tuturuuu/internal-api';
import { type RefObject, useRef, useState } from 'react';
import { isCurrentAssistantWorkspace } from './assistant-workspace-picker';
import {
  type AssistantFailureNotice,
  assistantFailureNotice,
} from './chat-assistant-notice';
import { roomMiraConsentKey } from './use-room-mira';

type Scope = Parameters<typeof isCurrentAssistantWorkspace>[1];
type Ask = { messageId: string; workspace: string; scope: Scope };

/**
 * Asks room @mira about a sent chat message and keeps its refusal. Retry
 * repeats the ask for the same message, which keys the request.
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
  const last = useRef<Ask | null>(null);
  const ask = async (next: Ask) => {
    last.current = next;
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
      if (mounted.current) {
        const searchIssue = result?.notices?.find(
          (notice) =>
            notice === 'search_credits_unavailable' ||
            notice === 'search_grounding_unavailable'
        );
        if (searchIssue) setNotice(searchIssue);
      }
    } catch (error) {
      if (mounted.current) setNotice(assistantFailureNotice(error));
      void queryClient.invalidateQueries({
        queryKey: roomMiraConsentKey(meetingId),
      });
    } finally {
      await queryClient.invalidateQueries({
        queryKey: ['meet-assistant-reviews', meetingId, selfUserId],
      });
      setThinking(false);
    }
  };
  const retry = () => {
    if (last.current && !thinking) void ask(last.current);
  };
  return { thinking, notice, ask, retry };
}
