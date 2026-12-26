import React, { useCallback, useMemo } from 'react';
import { FlatList, View, type ListRenderItemInfo } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  IconButton,
  matchesSearchQuery,
  normalizeSearchText,
  Screen,
  ScreenStateGate,
  SearchField,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { ChatListRow } from './ChatListRow';
import type { ChatConversationSummary } from './types';

export interface ChatListScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  conversations: readonly ChatConversationSummary[];
  onSelectConversation: (conversationId: string) => void;
  onCreateConversation?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
}

const keyExtractor = (item: ChatConversationSummary) => item.id;

export function ChatListScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  searchQuery,
  onSearchChange,
  conversations,
  onSelectConversation,
  onCreateConversation,
  onRetry,
  onBack,
}: ChatListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const normalizedQuery = normalizeSearchText(searchQuery);
  const visible = useMemo(() => {
    if (!normalizedQuery) return conversations;
    return conversations.filter((c) =>
      matchesSearchQuery([c.title, c.preview], searchQuery)
    );
  }, [conversations, normalizedQuery, searchQuery]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<ChatConversationSummary>) => (
      <ChatListRow
        item={item}
        onPressId={onSelectConversation}
        untitledLabel={m.chatUntitled}
        pinnedLabel={m.chatPinned}
        fromYouTemplate={m.chatPreviewFromYou}
        noMessagesLabel={m.chatNoMessagesTitle}
      />
    ),
    [
      m.chatNoMessagesTitle,
      m.chatPinned,
      m.chatPreviewFromYou,
      m.chatUntitled,
      onSelectConversation,
    ]
  );

  const listContentStyle = useMemo(
    () => ({ paddingBottom: theme.space['8'] }),
    [theme.space]
  );

  const effectiveStatus: ScreenStatus =
    status === 'ready' && visible.length === 0 ? 'empty' : status;

  return (
    <Screen
      title={m.chatTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        onCreateConversation ? (
          <IconButton
            icon="create-outline"
            accessibilityLabel={m.chatNew}
            onPress={onCreateConversation}
            testID="chat-new"
          />
        ) : null
      }
    >
      <View
        style={{
          paddingHorizontal: theme.mobile.gutter,
          paddingTop: theme.space['3'],
          paddingBottom: theme.space['2'],
        }}
      >
        <SearchField
          value={searchQuery}
          onChangeText={onSearchChange}
          placeholder={m.chatSearch}
          clearLabel={m.commonClearSearch}
          testID="chat-search"
        />
      </View>

      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={conversations.length > 0}
        errorBanner={errorBanner}
        emptyIcon="chatbubbles-outline"
        onRetry={onRetry}
        onEmptyAction={!normalizedQuery ? onCreateConversation : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: normalizedQuery
            ? m.commonNoSearchResults
            : m.chatNoConversationsTitle,
          emptyDescription: normalizedQuery
            ? undefined
            : m.chatNoConversationsDescription,
          emptyActionLabel: !normalizedQuery ? m.chatNew : undefined,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.chatRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.chatNoAccessTitle,
          noPermissionDescription: m.chatNoAccessDescription,
        }}
      >
        <FlatList
          data={visible}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          contentContainerStyle={listContentStyle}
          removeClippedSubviews
          initialNumToRender={16}
          maxToRenderPerBatch={16}
          windowSize={7}
          keyboardShouldPersistTaps="handled"
        />
      </ScreenStateGate>
    </Screen>
  );
}
