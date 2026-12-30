import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Badge, Banner, Button, Card, Text, useTheme } from '../../ui';
import { resolveSafeToolUrl, type SafeToolLink } from './toolUrl';
import type { AssistantMessageItem, AssistantToolStep } from './types';

export interface AssistantMessageCardProps {
  message: AssistantMessageItem;
  locale: Locale;
  assistantName?: string;
  canManage: boolean;
  retryDisabled?: boolean;
  reportDisabled?: boolean;
  onCopy?: (content: string) => void;
  onReply?: (message: AssistantMessageItem) => void;
  onRetryMessage?: (messageId: string) => void;
  onReportMessage?: (message: AssistantMessageItem) => void;
  onOpenToolLink?: (link: SafeToolLink) => void;
}

function toolBadgeTone(status: AssistantToolStep['status']) {
  if (status === 'done') return 'green' as const;
  if (status === 'failed') return 'destructive' as const;
  return 'blue' as const;
}

export function AssistantMessageCard({
  message,
  locale,
  assistantName,
  canManage,
  retryDisabled = false,
  reportDisabled = false,
  onCopy,
  onReply,
  onRetryMessage,
  onReportMessage,
  onOpenToolLink,
}: AssistantMessageCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const assistantLabel = assistantName?.trim() || m.miraChatTitle;

  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [expandedToolIds, setExpandedToolIds] = useState<readonly string[]>([]);

  const toggleTool = (id: string) => {
    setExpandedToolIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const statusBadge =
    message.status === 'sending'
      ? { label: m.chatStatusUnsent, tone: 'neutral' as const }
      : message.status === 'streaming'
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

  return (
    <Card testID={`assistant-message-${message.id}`}>
      <View style={{ gap: theme.space['2'] }}>
        <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
          <Text
            variant="label"
            tone={message.role === 'user' ? 'primary' : 'muted'}
          >
            {message.role === 'user' ? m.assistantYouLabel : assistantLabel}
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
          </View>
        </View>

        {message.thinkingText ? (
          <View style={{ gap: theme.space['1'] }}>
            <Button
              testID={`assistant-thinking-toggle-${message.id}`}
              label={
                thinkingOpen
                  ? m.assistantSeeLessLabel
                  : m.assistantThinkingStatus
              }
              size="sm"
              variant="ghost"
              onPress={() => setThinkingOpen((prev) => !prev)}
            />
            {thinkingOpen ? (
              <Text
                testID={`assistant-thinking-body-${message.id}`}
                variant="small"
                tone="muted"
              >
                {message.thinkingText}
              </Text>
            ) : null}
          </View>
        ) : null}

        {message.toolSteps && message.toolSteps.length > 0 ? (
          <View
            testID={`assistant-tools-${message.id}`}
            style={{ gap: theme.space['1.5'] }}
          >
            <Text variant="label" tone="muted">
              {formatMessage(
                m.assistantToolStepCount,
                { count: message.toolSteps.length },
                locale
              )}
            </Text>
            {message.toolSteps.map((step) => {
              const expanded = expandedToolIds.includes(step.id);
              const safeLink = resolveSafeToolUrl(step.resultUrl);
              const stepStatusLabel =
                step.status === 'done'
                  ? m.assistantToolStepDone
                  : step.status === 'failed'
                    ? m.assistantToolStepFailed
                    : m.assistantToolStepRunning;

              return (
                <View
                  key={step.id}
                  testID={`assistant-tool-${step.id}`}
                  style={[
                    styles.toolBox,
                    {
                      borderColor: theme.colors.border,
                      backgroundColor: theme.colors.surface,
                      borderRadius: theme.radius.sm,
                      padding: theme.space['2'],
                      gap: theme.space['1'],
                    },
                  ]}
                >
                  <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                    <Text variant="ui-sm" style={styles.flex}>
                      {step.label}
                    </Text>
                    <Badge
                      label={stepStatusLabel}
                      tone={toolBadgeTone(step.status)}
                    />
                  </View>
                  {step.summary ? (
                    <Text variant="small" tone="muted">
                      {step.summary}
                    </Text>
                  ) : null}
                  {step.detailText ? (
                    <Button
                      testID={`assistant-tool-toggle-${step.id}`}
                      label={
                        expanded
                          ? m.assistantToolStepHideDetails
                          : m.assistantToolStepDetails
                      }
                      size="sm"
                      variant="ghost"
                      onPress={() => toggleTool(step.id)}
                    />
                  ) : null}
                  {expanded && step.detailText ? (
                    <Text
                      testID={`assistant-tool-detail-${step.id}`}
                      variant="small"
                      tone="muted"
                    >
                      {step.detailText}
                    </Text>
                  ) : null}
                  {safeLink && onOpenToolLink ? (
                    <View style={{ gap: theme.space['1'] }}>
                      <Text
                        testID={`assistant-tool-host-${step.id}`}
                        variant="small"
                        tone="muted"
                      >
                        {safeLink.host}
                      </Text>
                      <Button
                        testID={`assistant-tool-link-${step.id}`}
                        label={m.meetOpenLink}
                        accessibilityLabel={`${m.meetOpenLink}: ${safeLink.host}`}
                        size="sm"
                        variant="outline"
                        onPress={() => onOpenToolLink(safeLink)}
                      />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : null}

        {message.content.length > 0 ? (
          <Text variant="body">{message.content}</Text>
        ) : null}

        {message.attachments && message.attachments.length > 0 ? (
          <View style={[styles.wrap, { gap: theme.space['1'] }]}>
            {message.attachments.map((att) => (
              <Badge
                key={att.id}
                label={
                  att.status === 'failed'
                    ? `${att.name} · ${m.assistantAttachmentFailedShort}`
                    : att.name
                }
                tone={att.status === 'failed' ? 'destructive' : 'neutral'}
              />
            ))}
          </View>
        ) : null}

        {message.denialMessage ? (
          <Banner title={message.denialMessage} tone="warning" />
        ) : null}

        <View style={[styles.wrap, { gap: theme.space['1'] }]}>
          {onCopy && message.content.length > 0 ? (
            <Button
              testID={`assistant-copy-${message.id}`}
              label={m.assistantCopyMessageAction}
              size="sm"
              variant="ghost"
              onPress={() => onCopy(message.content)}
            />
          ) : null}
          {canManage && onReply ? (
            <Button
              testID={`assistant-reply-${message.id}`}
              label={m.assistantReplyMessageAction}
              size="sm"
              variant="ghost"
              onPress={() => onReply(message)}
            />
          ) : null}
          {canManage &&
          (message.status === 'failed' || message.status === 'denied') &&
          onRetryMessage ? (
            <Button
              testID={`assistant-retry-${message.id}`}
              label={m.commonRetry}
              size="sm"
              variant="outline"
              disabled={retryDisabled}
              onPress={() => onRetryMessage(message.id)}
            />
          ) : null}
          {message.role === 'assistant' &&
          message.canReport &&
          onReportMessage ? (
            <Button
              testID={`assistant-report-${message.id}`}
              label={m.miraReportAction}
              size="sm"
              variant="ghost"
              disabled={reportDisabled}
              onPress={() => onReportMessage(message)}
            />
          ) : null}
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  toolBox: { borderWidth: 1 },
});
