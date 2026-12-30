import React from 'react';
import {
  Avatar,
  Badge,
  EmptyState,
  ListRow,
  Section,
  SkeletonRows,
} from '../../ui';
import {
  formatChatSearchMessagePreview,
  resolveChatConversationTitle,
  resolveChatSenderName,
  type ChatSearchConversationHit,
  type ChatSearchMessageHit,
} from './findTypes';

export interface ChatSearchResultListProps {
  trimmedQuery: string;
  isSearching: boolean;
  conversations: readonly ChatSearchConversationHit[];
  messages: readonly ChatSearchMessageHit[];
  conversationTitleMap: ReadonlyMap<string, string>;
  formatAttachmentCount: (count: number) => string;
  onSelectConversation: (conversationId: string, messageId?: string) => void;
  labels: {
    loading: string;
    searchMessages: string;
    searchHint: string;
    noSearchResults: string;
    conversationsSection: string;
    messagesSection: string;
    untitled: string;
    unknownSender: string;
    messageDeleted: string;
  };
}

export function ChatSearchResultList({
  trimmedQuery,
  isSearching,
  conversations,
  messages,
  conversationTitleMap,
  formatAttachmentCount,
  onSelectConversation,
  labels,
}: ChatSearchResultListProps) {
  const hasAnyResults = conversations.length > 0 || messages.length > 0;

  if (trimmedQuery.length === 0) {
    return (
      <EmptyState
        testID="chat-search-prompt"
        icon="search-outline"
        tone="blue"
        title={labels.searchMessages}
        description={labels.searchHint}
      />
    );
  }

  if (isSearching && !hasAnyResults) {
    return <SkeletonRows count={4} loadingLabel={labels.loading} />;
  }

  if (!hasAnyResults) {
    return (
      <EmptyState
        testID="chat-search-no-results"
        icon="search-outline"
        tone="gray"
        title={labels.noSearchResults}
      />
    );
  }

  return (
    <>
      {conversations.length > 0 ? (
        <Section title={labels.conversationsSection}>
          {conversations.map((conversation, index) => {
            const displayTitle = resolveChatConversationTitle(
              conversation,
              labels.untitled
            );
            return (
              <ListRow
                key={conversation.id}
                testID={`chat-search-conversation-${conversation.id}`}
                title={displayTitle}
                leading={
                  <Avatar
                    name={displayTitle}
                    uri={conversation.avatarUrl}
                    size={40}
                  />
                }
                divider={index < conversations.length - 1}
                onPress={() => onSelectConversation(conversation.id)}
              />
            );
          })}
        </Section>
      ) : null}

      {messages.length > 0 ? (
        <Section title={labels.messagesSection}>
          {messages.map((message, index) => {
            const senderName = resolveChatSenderName(
              message,
              labels.unknownSender
            );
            const preview = formatChatSearchMessagePreview(
              message,
              labels.messageDeleted,
              formatAttachmentCount
            );
            const conversationLabel =
              message.conversationTitle?.trim() ||
              conversationTitleMap.get(message.conversationId) ||
              undefined;

            return (
              <ListRow
                key={message.id}
                testID={`chat-search-message-${message.id}`}
                title={senderName}
                subtitle={preview || undefined}
                value={message.timeLabel ?? undefined}
                leading={
                  <Avatar
                    name={senderName}
                    uri={message.senderAvatarUrl}
                    size={40}
                  />
                }
                trailing={
                  conversationLabel ? (
                    <Badge label={conversationLabel} tone="gray" calm />
                  ) : undefined
                }
                divider={index < messages.length - 1}
                onPress={() =>
                  onSelectConversation(message.conversationId, message.id)
                }
              />
            );
          })}
        </Section>
      ) : isSearching ? (
        <SkeletonRows count={2} loadingLabel={labels.loading} />
      ) : null}
    </>
  );
}
