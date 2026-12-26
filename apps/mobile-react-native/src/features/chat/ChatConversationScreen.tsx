import React, { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Screen,
  ScreenStateGate,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { ChatMessageItem } from './ChatMessageItem';
import type { ChatMessageRow } from './types';

export interface ChatConversationScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  title: string;
  subtitle?: string;
  /** Ordered newest-first for inverted FlatList rendering. */
  messages: readonly ChatMessageRow[];
  hasOlderMessages?: boolean;
  loadingOlder?: boolean;
  sending?: boolean;
  readOnly?: boolean;
  onLoadOlder?: () => void;
  onSendMessage: (content: string) => void | Promise<void>;
  onSendError?: (error: unknown) => void;
  onRetryMessage?: (messageId: string) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

const keyExtractor = (item: ChatMessageRow) => item.id;

export function ChatConversationScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  title,
  subtitle,
  messages,
  hasOlderMessages = false,
  loadingOlder = false,
  sending = false,
  readOnly = false,
  onLoadOlder,
  onSendMessage,
  onSendError,
  onRetryMessage,
  onRetry,
  onBack,
}: ChatConversationScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [draft, setDraft] = useState('');

  const { isLocked, run } = useSubmitLock({
    locked: sending,
    onError: onSendError,
  });

  const handleSend = useCallback(() => {
    const trimmed = draft.trim();
    if (trimmed.length === 0 || isLocked) return;
    setDraft('');
    run(() => {
      try {
        const result = onSendMessage(trimmed);
        if (result && typeof (result as Promise<void>).then === 'function') {
          return result.catch((error: unknown) => {
            setDraft((current) =>
              current.trim().length === 0 ? trimmed : current
            );
            throw error;
          });
        }
        return undefined;
      } catch (error: unknown) {
        setDraft((current) =>
          current.trim().length === 0 ? trimmed : current
        );
        throw error;
      }
    });
  }, [draft, isLocked, onSendMessage, run]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<ChatMessageRow>) => (
      <ChatMessageItem
        item={item}
        deletedLabel={m.chatMessageDeleted}
        unsentLabel={m.chatStatusUnsent}
        failedLabel={m.chatStatusFailed}
        retryLabel={m.chatRetry}
        onRetryById={onRetryMessage}
      />
    ),
    [
      m.chatMessageDeleted,
      m.chatRetry,
      m.chatStatusFailed,
      m.chatStatusUnsent,
      onRetryMessage,
    ]
  );

  const listFooter = useMemo(() => {
    if (!hasOlderMessages || !onLoadOlder) return null;
    return (
      <View
        style={{
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['3'],
        }}
      >
        <Button
          label={m.chatLoadOlderMessages}
          variant="outline"
          loading={loadingOlder}
          disabled={loadingOlder}
          onPress={onLoadOlder}
          fullWidth
          testID="chat-load-older"
        />
      </View>
    );
  }, [
    hasOlderMessages,
    loadingOlder,
    m.chatLoadOlderMessages,
    onLoadOlder,
    theme.mobile.gutter,
    theme.space,
  ]);

  const listContentStyle = useMemo(
    () => ({ paddingVertical: theme.space['2'] }),
    [theme.space]
  );

  const effectiveStatus: ScreenStatus =
    status === 'ready' && messages.length === 0 ? 'empty' : status;

  return (
    <Screen
      title={title.trim() || m.chatUntitled}
      subtitle={subtitle}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <View style={styles.flex}>
        <ScreenStateGate
          status={effectiveStatus}
          offline={offline}
          hasSavedContent={messages.length > 0}
          errorBanner={errorBanner}
          emptyIcon="chatbubble-ellipses-outline"
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.chatNoMessagesTitle,
            errorTitle: m.chatMessagesLoadError,
            retryLabel: m.chatRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.chatNoAccessTitle,
            noPermissionDescription: m.chatNoAccessDescription,
          }}
        >
          <FlatList
            data={messages}
            keyExtractor={keyExtractor}
            renderItem={renderItem}
            inverted
            ListFooterComponent={listFooter}
            contentContainerStyle={listContentStyle}
            initialNumToRender={20}
            maxToRenderPerBatch={20}
            windowSize={9}
            keyboardDismissMode="on-drag"
          />
        </ScreenStateGate>
      </View>

      {!readOnly && status !== 'no-permission' ? (
        <View
          style={[
            styles.composer,
            {
              borderTopColor: theme.colors.border,
              backgroundColor: theme.colors.background,
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['2'],
              gap: theme.space['2'],
            },
          ]}
        >
          <View style={styles.flex}>
            <TextField
              value={draft}
              onChangeText={setDraft}
              placeholder={m.chatMessagePlaceholder}
              testID="chat-composer-input"
            />
          </View>
          <Button
            label={m.chatSendAction}
            loading={isLocked}
            disabled={isLocked || draft.trim().length === 0}
            onPress={handleSend}
            testID="chat-composer-send"
          />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
