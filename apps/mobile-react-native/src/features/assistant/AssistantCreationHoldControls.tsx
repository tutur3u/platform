import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Card,
  Dialog,
  IconButton,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import type { AssistantNewChatResetOutcome } from './chatTypes';

export interface AssistantCreationHoldBannerProps {
  /** Required account + workspace key; resets local dismissal on change. */
  scopeKey: string;
  /** Identifier of the unresolved creation attempt; a new failed attempt shows the banner again. */
  attemptId?: string | null;
  visible: boolean;
  locale?: Locale;
  offline?: boolean;
  canViewHistory?: boolean;
  canStartNewChat?: boolean;
  onCheckHistory?: () => void | Promise<void>;
  onStartNewChat?: () => void | Promise<void>;
  onDismiss?: () => void;
  testID?: string;
}

/**
 * Matches Flutter `AssistantCreationHoldBanner` (`assistant_creation_hold_banner.dart`):
 * non-blocking notice with Check history, Start a new chat, and Dismiss actions.
 * Dismissal is scoped to `scopeKey` + `attemptId` and never clears the durable hold.
 */
export function AssistantCreationHoldBanner({
  scopeKey,
  attemptId = null,
  visible,
  locale = 'en',
  offline = false,
  canViewHistory = false,
  canStartNewChat = false,
  onCheckHistory,
  onStartNewChat,
  onDismiss,
  testID = 'assistant-creation-hold-banner',
}: AssistantCreationHoldBannerProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const startLock = useSubmitLock();
  const epochRef = useRef(0);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  const currentScopeToken = `${scopeKey}::${attemptId ?? 'default'}`;

  useEffect(() => {
    epochRef.current += 1;
  }, [scopeKey, attemptId]);

  if (!visible || dismissedKey === currentScopeToken) return null;

  const handleDismiss = () => {
    setDismissedKey(currentScopeToken);
    onDismiss?.();
  };

  const handleStartNew = () => {
    if (!onStartNewChat || !canStartNewChat || offline) return;
    const captured = epochRef.current;
    startLock.run(async () => {
      if (epochRef.current !== captured) return;
      await onStartNewChat();
    });
  };

  return (
    <Card
      testID={testID}
      style={{
        backgroundColor: theme.hues.orange.calm,
        borderColor: theme.hues.orange.fill,
        gap: theme.space['2'],
      }}
    >
      <View style={[styles.headerRow, { gap: theme.space['2'] }]}>
        <Text
          variant="body-sm"
          style={[styles.flex, { color: theme.hues.orange.ink }]}
        >
          {m.assistantCreationHoldBannerMessage}
        </Text>
        <IconButton
          testID="assistant-creation-hold-dismiss"
          icon="close"
          size={18}
          accessibilityLabel={m.assistantCreationHoldDismiss}
          onPress={handleDismiss}
        />
      </View>

      <View style={[styles.actionsRow, { gap: theme.space['2'] }]}>
        {canViewHistory && onCheckHistory ? (
          <Button
            testID="assistant-creation-hold-history"
            label={m.assistantNewChatInspectHistory}
            size="sm"
            variant="ghost"
            onPress={() => {
              void onCheckHistory();
            }}
          />
        ) : null}
        {canStartNewChat && onStartNewChat ? (
          <Button
            testID="assistant-creation-hold-new"
            label={m.assistantNewChatConfirmCreation}
            size="sm"
            variant="outline"
            loading={startLock.isLocked}
            disabled={offline || startLock.isLocked}
            onPress={handleStartNew}
          />
        ) : null}
      </View>
    </Card>
  );
}

export interface AssistantNewChatConfirmationDialogProps {
  /** Required account + workspace key; changing it closes the dialog and cancels stale taps. */
  scopeKey: string;
  conversationId?: string | null;
  visible: boolean;
  locale?: Locale;
  canViewHistory?: boolean;
  onCancel: () => void;
  onInspectHistory: () => void | Promise<void>;
  onConfirmNewChat: () => void | Promise<void>;
}

/**
 * Matches Flutter `showAssistantNewChatConfirmation` (`assistant_new_chat_confirmation.dart`):
 * explains that the earlier conversation may already be saved and offers
 * Cancel, Check history, and Start a new chat.
 */
export function AssistantNewChatConfirmationDialog({
  scopeKey,
  conversationId = null,
  visible,
  locale = 'en',
  canViewHistory = false,
  onCancel,
  onInspectHistory,
  onConfirmNewChat,
}: AssistantNewChatConfirmationDialogProps) {
  const m = getMessages(locale);
  const confirmLock = useSubmitLock();
  const epochRef = useRef(0);
  const prevScopeRef = useRef(`${scopeKey}::${conversationId ?? ''}`);

  useEffect(() => {
    const next = `${scopeKey}::${conversationId ?? ''}`;
    if (prevScopeRef.current !== next) {
      prevScopeRef.current = next;
      epochRef.current += 1;
      if (visible) onCancel();
    }
  }, [scopeKey, conversationId, visible, onCancel]);

  const handleConfirm = () => {
    const captured = epochRef.current;
    confirmLock.run(async () => {
      if (epochRef.current !== captured) return;
      await onConfirmNewChat();
    });
  };

  return (
    <Dialog
      visible={visible}
      title={m.assistantNewChatConfirmationTitle}
      description={m.assistantNewChatConfirmationDescription}
      confirmLabel={m.assistantNewChatConfirmCreation}
      cancelLabel={m.commonCancel}
      confirmLoading={confirmLock.isLocked}
      onConfirm={handleConfirm}
      onCancel={onCancel}
      testID="assistant-new-chat-confirmation-dialog"
    >
      {canViewHistory ? (
        <Button
          testID="assistant-new-chat-inspect-history"
          label={m.assistantNewChatInspectHistory}
          variant="ghost"
          disabled={confirmLock.isLocked}
          onPress={() => {
            onCancel();
            void onInspectHistory();
          }}
        />
      ) : null}
    </Dialog>
  );
}

export function assistantNewChatResetMessage(
  outcome: AssistantNewChatResetOutcome,
  locale: Locale = 'en'
): string | null {
  const m = getMessages(locale);
  switch (outcome) {
    case 'deniedBeforeEffect':
      return m.assistantNewChatResetDenied;
    case 'uncertain':
      return m.assistantNewChatResetUncertain;
    case 'committedStale':
      return m.assistantNewChatResetCommittedStale;
    case 'cleanupFailed':
      return m.assistantNewChatResetCleanupFailed;
    case 'committedCurrent':
      return null;
  }
}

export interface AssistantNewChatResetStatusDialogProps {
  /** Required account + workspace key; changing it closes the dialog. */
  scopeKey: string;
  conversationId?: string | null;
  visible: boolean;
  message: string | null;
  locale?: Locale;
  onDone: () => void;
  onInspectHistory: () => void;
}

/**
 * Matches Flutter `showAssistantNewChatResetStatus` (`assistant_new_chat_confirmation.dart`):
 * shows uncertainty/denial copy with Done and Check history actions.
 */
export function AssistantNewChatResetStatusDialog({
  scopeKey,
  conversationId = null,
  visible,
  message,
  locale = 'en',
  onDone,
  onInspectHistory,
}: AssistantNewChatResetStatusDialogProps) {
  const m = getMessages(locale);
  const prevScopeRef = useRef(`${scopeKey}::${conversationId ?? ''}`);

  useEffect(() => {
    const next = `${scopeKey}::${conversationId ?? ''}`;
    if (prevScopeRef.current !== next) {
      prevScopeRef.current = next;
      if (visible) onDone();
    }
  }, [scopeKey, conversationId, visible, onDone]);

  return (
    <Dialog
      visible={visible && Boolean(message)}
      title={m.assistantNewChatConfirmationTitle}
      description={message ?? undefined}
      confirmLabel={m.assistantNewChatInspectHistory}
      cancelLabel={m.commonDone}
      onConfirm={onInspectHistory}
      onCancel={onDone}
      testID="assistant-new-chat-reset-status-dialog"
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
});
