import { useEffect, useRef } from 'react';
import { usePageVisibility } from '../../../hooks/use-page-visibility';
import { useMarkChatConversationRead } from './hooks';

/**
 * Marks the open conversation as read up to its newest message, only while the
 * page can be seen. A page loaded in a background tab, or kept open behind
 * another app, waits until the person comes back to it.
 */
export function useMarkVisibleConversationRead({
  conversationId,
  messageId,
  wsId,
}: {
  /** Null when nothing may be marked as read. */
  conversationId: string | null;
  messageId: string | null;
  wsId: string;
}) {
  const pageVisible = usePageVisibility();
  const { mutate } = useMarkChatConversationRead({ conversationId, wsId });
  // Everyone in the conversation hears about each mark, so coming back to a
  // page with nothing new must not send another.
  const marked = useRef<string | null>(null);

  useEffect(() => {
    if (!pageVisible || !conversationId || !messageId) return;
    const mark = `${wsId}/${conversationId}/${messageId}`;
    if (marked.current === mark) return;
    marked.current = mark;
    mutate(messageId, {
      onError: () => {
        if (marked.current === mark) marked.current = null;
      },
    });
  }, [conversationId, messageId, mutate, pageVisible, wsId]);
}
