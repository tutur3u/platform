import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  IconButton,
  Text,
  useTheme,
} from '../../ui';
import { AssistantAttachmentStrip } from './AssistantAttachmentStrip';
import { AssistantFormattedAnswer } from './AssistantFormattedAnswer';
import { AssistantMessageReactionsBar } from './AssistantMessageReactionsBar';
import { AssistantOrderedMessageParts } from './AssistantOrderedMessageParts';
import type {
  AssistantOpenLinkHandler,
  AssistantRenderUiAction,
  AssistantRenderUiTasksInsight,
  AssistantRenderUiTimeStats,
  AssistantRichMessage,
  SafeToolLink,
} from './chatTypes';

export interface AssistantRichMessageCardProps {
  scopeKey: string;
  conversationId?: string | null;
  message: AssistantRichMessage;
  /** Required host check; returns true only for URLs belonging to our own server or file storage. */
  isOwnMediaUrl: (url: string) => boolean;
  locale?: Locale;
  assistantName?: string;
  actorId?: string | null;
  canManage: boolean;
  canReact?: boolean;
  offline?: boolean;
  retryDisabled?: boolean;
  tasksInsight?: AssistantRenderUiTasksInsight | null;
  timeStats?: AssistantRenderUiTimeStats | null;
  onOpenActions?: (message: AssistantRichMessage) => void;
  onToggleReaction?: (
    messageId: string,
    reactionValue: string
  ) => void | Promise<void>;
  onRefreshReactions?: (messageId: string) => void | Promise<void>;
  onRetryMessage?: (messageId: string) => void;
  onRetryAttachment?: (attachmentId: string) => void | Promise<void>;
  onOpenDocument?: AssistantOpenLinkHandler;
  onRequestOpenLink?: (link: SafeToolLink) => void;
  onRenderUiAction?: (action: AssistantRenderUiAction) => void | Promise<void>;
  onPickRenderUiFiles?: (
    fieldKey: string
  ) => Promise<readonly string[]> | readonly string[];
  resolveFieldName?: (fieldKey: string, value: string) => string | null;
}

/**
 * Rich message card supporting formatted markdown, Mermaid source blocks, ordered parts
 * (thinking, tools, render_ui, generated images, citations), rich attachments with inspected
 * metadata, interrupted streaming state, reactions, and long-press/button message actions.
 */
export function AssistantRichMessageCard({
  scopeKey,
  conversationId = null,
  message,
  isOwnMediaUrl,
  locale = 'en',
  assistantName,
  actorId = null,
  canManage,
  canReact = false,
  offline = false,
  retryDisabled = false,
  tasksInsight = null,
  timeStats = null,
  onOpenActions,
  onToggleReaction,
  onRefreshReactions,
  onRetryMessage,
  onRetryAttachment,
  onOpenDocument,
  onRequestOpenLink,
  onRenderUiAction,
  onPickRenderUiFiles,
  resolveFieldName,
}: AssistantRichMessageCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const assistantLabel = assistantName?.trim() || m.miraChatTitle;
  const isUser = message.role === 'user';
  const hasOrderedParts = Boolean(message.parts && message.parts.length > 0);
  const isStreaming = message.status === 'streaming';

  const statusBadge =
    message.status === 'sending'
      ? { label: m.chatStatusUnsent, tone: 'neutral' as const }
      : isStreaming
        ? {
            label: formatMessage(
              m.assistantReplying,
              { name: assistantLabel },
              locale
            ),
            tone: 'blue' as const,
          }
        : message.status === 'failed'
          ? { label: m.chatStatusFailed, tone: 'destructive' as const }
          : message.status === 'denied'
            ? { label: m.assistantReplyUnavailable, tone: 'orange' as const }
            : null;

  const receiptLabel =
    isUser && message.receiptStatus === 'read'
      ? m.assistantMessageRead
      : isUser && message.receiptStatus === 'delivered'
        ? m.assistantMessageDelivered
        : null;

  return (
    <Pressable
      testID={`assistant-rich-message-press-${message.id}`}
      onLongPress={onOpenActions ? () => onOpenActions(message) : undefined}
    >
      <Card testID={`assistant-rich-message-${message.id}`}>
        <View style={{ gap: theme.space['2'] }}>
          <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
            <Text variant="label" tone={isUser ? 'primary' : 'muted'}>
              {isUser ? m.assistantYouLabel : assistantLabel}
            </Text>
            <View style={[styles.row, { gap: theme.space['1'] }]}>
              {statusBadge ? (
                <Badge label={statusBadge.label} tone={statusBadge.tone} />
              ) : null}
              {message.createdAtLabel ? (
                <Text variant="small" tone="muted">
                  {message.createdAtLabel}
                </Text>
              ) : null}
              {receiptLabel ? (
                <Text variant="small" tone="muted">
                  {receiptLabel}
                </Text>
              ) : null}
              {onOpenActions ? (
                <IconButton
                  testID={`assistant-message-actions-open-${message.id}`}
                  icon="ellipsis-horizontal"
                  size={18}
                  accessibilityLabel={m.assistantMessageActionsTitle}
                  onPress={() => onOpenActions(message)}
                />
              ) : null}
            </View>
          </View>

          {message.replyPreview ? (
            <View
              testID={`assistant-reply-preview-${message.id}`}
              style={[
                styles.replyBox,
                {
                  borderLeftColor: theme.colors.borderStrong,
                  backgroundColor: theme.colors.surfaceSunken,
                  padding: theme.space['2'],
                  borderRadius: theme.radius.sm,
                },
              ]}
            >
              <Text variant="label" tone="muted">
                {message.replyPreview.senderLabel}
              </Text>
              <Text variant="small" tone="muted" numberOfLines={2}>
                {message.replyPreview.text}
              </Text>
            </View>
          ) : null}

          {!isUser && hasOrderedParts ? (
            <AssistantOrderedMessageParts
              scopeKey={scopeKey}
              conversationId={conversationId}
              messageId={message.id}
              parts={message.parts!}
              isOwnMediaUrl={isOwnMediaUrl}
              locale={locale}
              isStreaming={isStreaming}
              interrupted={Boolean(message.interrupted)}
              canManage={canManage}
              offline={offline}
              tasksInsight={tasksInsight}
              timeStats={timeStats}
              onRenderUiAction={onRenderUiAction}
              onPickRenderUiFiles={onPickRenderUiFiles}
              resolveFieldName={resolveFieldName}
              onRequestOpenLink={onRequestOpenLink}
            />
          ) : message.content.length > 0 || message.interrupted ? (
            <AssistantFormattedAnswer
              scopeKey={scopeKey}
              conversationId={conversationId}
              content={message.content}
              isOwnMediaUrl={isOwnMediaUrl}
              locale={locale}
              collapsible={isUser && !isStreaming}
              interrupted={Boolean(message.interrupted)}
              onRequestOpenLink={onRequestOpenLink}
              testID={`assistant-answer-${message.id}`}
            />
          ) : null}

          {message.transcript && message.transcript.trim().length > 0 ? (
            <AssistantFormattedAnswer
              scopeKey={scopeKey}
              conversationId={conversationId}
              content={message.transcript.trim()}
              isOwnMediaUrl={isOwnMediaUrl}
              locale={locale}
              tone="muted"
              onRequestOpenLink={onRequestOpenLink}
              testID={`assistant-transcript-${message.id}`}
            />
          ) : null}

          {message.richAttachments && message.richAttachments.length > 0 ? (
            <AssistantAttachmentStrip
              scopeKey={scopeKey}
              conversationId={conversationId}
              attachments={message.richAttachments}
              locale={locale}
              offline={offline}
              onRetry={onRetryAttachment}
              onOpenDocument={onOpenDocument}
              testID={`assistant-message-attachments-${message.id}`}
            />
          ) : null}

          {message.denialMessage ? (
            <Banner title={message.denialMessage} tone="warning" />
          ) : null}

          {message.reactions && message.reactions.length > 0 ? (
            <AssistantMessageReactionsBar
              scopeKey={scopeKey}
              conversationId={conversationId}
              messageId={message.id}
              reactions={message.reactions}
              actorId={actorId}
              locale={locale}
              canReact={Boolean(message.isPersisted) && canReact}
              offline={offline}
              reactionRefreshRequired={Boolean(message.reactionRefreshRequired)}
              onToggleReaction={onToggleReaction}
              onRefreshReactions={onRefreshReactions}
            />
          ) : message.reactionRefreshRequired && onRefreshReactions ? (
            <AssistantMessageReactionsBar
              scopeKey={scopeKey}
              conversationId={conversationId}
              messageId={message.id}
              reactions={[]}
              actorId={actorId}
              locale={locale}
              canReact={false}
              offline={offline}
              reactionRefreshRequired
              onRefreshReactions={onRefreshReactions}
            />
          ) : null}

          {canManage &&
          (message.status === 'failed' || message.status === 'denied') &&
          onRetryMessage ? (
            <View style={styles.row}>
              <Button
                testID={`assistant-retry-${message.id}`}
                label={m.commonRetry}
                size="sm"
                variant="outline"
                disabled={retryDisabled}
                onPress={() => onRetryMessage(message.id)}
              />
            </View>
          ) : null}
        </View>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  replyBox: {
    borderLeftWidth: 2,
    gap: 2,
  },
});
