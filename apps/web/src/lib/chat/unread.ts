import type { ChatUnreadSummary } from '@tuturuuu/internal-api/chat';
import { getChatConversationScope } from '@tuturuuu/ui/chat/utils';
import type { ChatConversation } from '@/lib/chat/private-rpc';

/** How many of the latest conversations are looked through. */
export const UNREAD_LOOKBACK = 40;
const UNREAD_ROWS = 5;

/**
 * What Home may know about unread messages: names and numbers, nothing a
 * message says. A conversation counts only for someone who is in it, because
 * for a channel a person never joined every message ever sent is "unread".
 */
export function summarizeUnreadChat(
  conversations: ChatConversation[],
  actorUserId: string
): ChatUnreadSummary {
  const unread = conversations.flatMap((conversation) => {
    const own = conversation.members.find(
      ({ userId }) => userId === actorUserId
    );
    if (!own || own.archivedAt || own.mutedAt) return [];
    if (conversation.archivedAt || !(conversation.unreadCount > 0)) return [];
    // Conversations with visitors of a website have an inbox of their own.
    const scope = getChatConversationScope(conversation);
    if (scope === 'external') return [];

    const other =
      conversation.type === 'direct'
        ? conversation.members.find(({ userId }) => userId !== actorUserId)
            ?.user
        : undefined;
    // Someone without a name goes by their handle, and that stays in Chat.
    const person =
      other?.displayName === other?.handle ? null : other?.displayName;
    return [
      {
        id: conversation.id,
        name: conversation.title || person || null,
        scope,
        type: conversation.type,
        unread: conversation.unreadCount,
      },
    ];
  });
  return {
    conversations: unread.slice(0, UNREAD_ROWS),
    more: unread.length > UNREAD_ROWS,
  };
}
