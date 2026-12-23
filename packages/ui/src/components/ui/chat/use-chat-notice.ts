import { useQueryClient } from '@tanstack/react-query';
import type { ChatConversation } from '@tuturuuu/internal-api';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { toast } from '../sonner';
import type { ChatNotice } from './chat-conversation-notice';
import { getCreateConversationErrorDescription } from './create-conversation-dialog-utils';
import { useCreateChatConversation } from './hooks';
import { chatQueryKeys } from './query-keys';
import type { useLinkedConversation } from './use-linked-conversation';
import { isArchivedPersonalChat, isPostgresUuid } from './utils';

/**
 * Why no messages are shown and what can be done about it: the conversation is
 * archived, it is missing, or it could not be looked up.
 */
export function useChatNotice({
  conversation,
  currentUserId,
  linked,
  onOpen,
  onShowConversations,
  requested,
  wsId,
}: {
  conversation: ChatConversation | null;
  currentUserId: string;
  linked: Pick<
    ReturnType<typeof useLinkedConversation>,
    'failed' | 'pending' | 'retry' | 'retrying'
  >;
  onOpen: (conversationId: string) => void;
  onShowConversations: () => void;
  /** True when the address names a conversation. */
  requested: boolean;
  wsId: string;
}) {
  const t = useTranslations('chat');
  const queryClient = useQueryClient();
  const createConversation = useCreateChatConversation(wsId);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const acted = useRef(false);

  // Starting a direct chat again brings the archived one back with its history.
  // An archived group was left, and nothing brings it back.
  const others =
    conversation?.type === 'direct'
      ? conversation.members.filter(({ userId }) => userId !== currentUserId)
      : [];
  const other = others.length === 1 ? others[0]?.userId : undefined;
  const restoreWith = other && isPostgresUuid(other) ? other : undefined;

  async function restore(participantUserId: string) {
    try {
      const { conversation: restored } = await createConversation.mutateAsync({
        participantUserIds: [participantUserId],
        type: 'direct',
      });
      // The lookup may still hold the archived one, and an old chat is not
      // among the newest ones in the list.
      queryClient.setQueryData(
        chatQueryKeys.linkedConversation(wsId, restored.id, 'all'),
        restored
      );
      onOpen(restored.id);
    } catch (error) {
      toast.error(t('restore_chat_failed'), {
        description: getCreateConversationErrorDescription(error, t),
      });
    }
  }

  const act = (action: () => void) => () => {
    acted.current = true;
    action();
  };

  let notice: ChatNotice | null = null;
  if (isArchivedPersonalChat(conversation)) {
    notice = {
      action: restoreWith
        ? {
            busy: createConversation.isPending,
            label: t('restore_chat'),
            onClick: act(() => void restore(restoreWith)),
          }
        : undefined,
      description: t(
        restoreWith
          ? 'conversation_is_archived_restorable'
          : 'conversation_is_archived_description'
      ),
      title: t('conversation_is_archived'),
    };
  } else if (requested && !conversation && linked.failed) {
    notice = {
      action: {
        busy: linked.retrying,
        label: t('try_again'),
        onClick: act(linked.retry),
      },
      description: t('conversation_open_failed_description'),
      title: t('conversation_open_failed'),
    };
  } else if (requested && !conversation && !linked.pending) {
    notice = {
      action: {
        label: t('show_conversations'),
        onClick: act(onShowConversations),
      },
      description: t('conversation_not_found_description'),
      title: t('conversation_not_found'),
    };
  }

  // The pressed button goes away with the notice. Its focus moves to the title
  // of what opened instead.
  const showing = notice !== null;
  useEffect(() => {
    if (showing || !acted.current) return;
    acted.current = false;
    if (!document.activeElement || document.activeElement === document.body)
      titleRef.current?.focus();
  }, [showing]);

  return { notice, titleRef };
}
