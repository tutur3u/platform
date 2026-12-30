import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Badge, Button, Card, Text, useTheme } from '../../ui';
import {
  AssistantFormattedAnswer,
  AssistantGeneratedImageCard,
  AssistantSourceLinkItem,
} from './AssistantFormattedAnswer';
import { AssistantRenderUiCard } from './AssistantRenderUiCard';
import {
  formatUnknownResultAsPlainText,
  resolveRenderUiSpec,
} from './assistantRenderUiParser';
import type {
  AssistantRenderUiAction,
  AssistantRenderUiTasksInsight,
  AssistantRenderUiTimeStats,
  AssistantRichMessagePart,
  SafeToolLink,
} from './chatTypes';

export interface AssistantOrderedMessagePartsProps {
  /** Required account + workspace key; resets expanded thinking/tool details on change. */
  scopeKey: string;
  conversationId?: string | null;
  messageId: string;
  parts: readonly AssistantRichMessagePart[];
  /** Required host check; returns true only for URLs belonging to our own server or file storage. */
  isOwnMediaUrl: (url: string) => boolean;
  locale?: Locale;
  isStreaming?: boolean;
  interrupted?: boolean;
  canManage?: boolean;
  offline?: boolean;
  tasksInsight?: AssistantRenderUiTasksInsight | null;
  timeStats?: AssistantRenderUiTimeStats | null;
  onRenderUiAction?: (action: AssistantRenderUiAction) => void | Promise<void>;
  onPickRenderUiFiles?: (
    fieldKey: string
  ) => Promise<readonly string[]> | readonly string[];
  resolveFieldName?: (fieldKey: string, value: string) => string | null;
  onRequestOpenLink?: (link: SafeToolLink) => void;
}

function extractInlineImage(part: AssistantRichMessagePart): {
  imageUrl: string | null;
  storagePath: string | null;
} | null {
  if (
    part.type !== 'dynamic-tool' ||
    part.state !== 'output-available' ||
    typeof part.output !== 'object' ||
    part.output === null
  ) {
    return null;
  }
  const out = part.output as Record<string, unknown>;
  const imageUrl = typeof out.imageUrl === 'string' ? out.imageUrl : null;
  const storagePath =
    typeof out.storagePath === 'string' ? out.storagePath : null;
  if (!imageUrl && !storagePath) return null;
  if (
    part.toolName !== 'generate_image' &&
    part.toolName !== 'create_image' &&
    out.kind !== 'generated_image'
  ) {
    return null;
  }
  return { imageUrl, storagePath };
}

/**
 * Matches Flutter `assistantOrderedPartWidgets` (`assistant_ordered_parts.dart`):
 * preserves exact source order for reasoning, text, tools (inline images, render_ui,
 * completed action cards), and source-url citations, and safely renders any unknown
 * part type as plain text without crashing.
 */
export function AssistantOrderedMessageParts({
  scopeKey,
  conversationId = null,
  messageId,
  parts,
  isOwnMediaUrl,
  locale = 'en',
  isStreaming = false,
  interrupted = false,
  canManage = false,
  offline = false,
  tasksInsight = null,
  timeStats = null,
  onRenderUiAction,
  onPickRenderUiFiles,
  resolveFieldName,
  onRequestOpenLink,
}: AssistantOrderedMessagePartsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [expandedTools, setExpandedTools] = useState<readonly string[]>([]);

  useEffect(() => {
    setThinkingOpen(false);
    setExpandedTools([]);
  }, [scopeKey, conversationId, messageId]);

  const reasoningText = parts
    .filter((p) => p.type === 'reasoning' && typeof p.text === 'string')
    .map((p) => p.text!.trim())
    .filter((t) => t.length > 0)
    .join('\n\n');

  let showedReasoning = false;

  const toggleTool = (toolKey: string) => {
    setExpandedTools((prev) =>
      prev.includes(toolKey)
        ? prev.filter((item) => item !== toolKey)
        : [...prev, toolKey]
    );
  };

  const rendered = parts.map((part, index) => {
    const key = `${messageId}-part-${index}`;

    if (part.type === 'step-start') {
      return null;
    }

    if (part.type === 'reasoning') {
      if (showedReasoning || reasoningText.length === 0) return null;
      showedReasoning = true;
      return (
        <View key={key} style={{ gap: theme.space['1'] }}>
          <Button
            testID={`assistant-part-thinking-toggle-${messageId}`}
            label={
              thinkingOpen ? m.assistantSeeLessLabel : m.assistantThinkingStatus
            }
            size="sm"
            variant="ghost"
            onPress={() => setThinkingOpen((prev) => !prev)}
          />
          {thinkingOpen ? (
            <Text variant="small" tone="muted">
              {reasoningText}
            </Text>
          ) : null}
        </View>
      );
    }

    if (part.type === 'text') {
      const text = part.text?.trim() ?? '';
      if (text.length === 0) return null;
      return (
        <AssistantFormattedAnswer
          key={key}
          scopeKey={scopeKey}
          conversationId={conversationId}
          content={text}
          isOwnMediaUrl={isOwnMediaUrl}
          locale={locale}
          onRequestOpenLink={onRequestOpenLink}
          testID={`assistant-text-part-${index}`}
        />
      );
    }

    if (part.type === 'source-url') {
      if (!part.url) return null;
      return (
        <AssistantSourceLinkItem
          key={key}
          url={part.url}
          title={part.title}
          locale={locale}
          onRequestOpenLink={onRequestOpenLink}
          testID={`assistant-source-part-${index}`}
        />
      );
    }

    if (part.type === 'dynamic-tool') {
      const inlineImg = extractInlineImage(part);
      if (inlineImg) {
        return (
          <AssistantGeneratedImageCard
            key={key}
            scopeKey={scopeKey}
            conversationId={conversationId}
            image={{
              id: part.toolCallId ?? key,
              imageUrl: inlineImg.imageUrl,
              storagePath: inlineImg.storagePath,
            }}
            isOwnMediaUrl={isOwnMediaUrl}
            locale={locale}
          />
        );
      }

      if (
        part.toolName === 'render_ui' &&
        part.state === 'output-available' &&
        resolveRenderUiSpec(part.output) !== null
      ) {
        return (
          <AssistantRenderUiCard
            key={key}
            scopeKey={scopeKey}
            conversationId={conversationId}
            output={part.output}
            isOwnMediaUrl={isOwnMediaUrl}
            locale={locale}
            canManage={canManage}
            offline={offline}
            tasksInsight={tasksInsight}
            timeStats={timeStats}
            onAction={onRenderUiAction}
            onPickFiles={onPickRenderUiFiles}
            resolveFieldName={resolveFieldName}
            onRequestOpenLink={onRequestOpenLink}
            testID={`assistant-render-ui-part-${index}`}
          />
        );
      }

      const toolKey = part.toolCallId ?? key;
      const expanded = expandedTools.includes(toolKey);
      const isRunning =
        isStreaming &&
        (part.state === 'input-streaming' || part.state === 'input-available');
      const isFailed = part.state === 'output-error' || part.state === 'error';
      const detailText = formatUnknownResultAsPlainText({
        ...(part.input !== undefined ? { input: part.input } : {}),
        ...(part.output !== undefined ? { output: part.output } : {}),
      });

      return (
        <Card
          key={key}
          testID={`assistant-tool-part-${index}`}
          style={{ gap: theme.space['1.5'] }}
        >
          <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
            <Text variant="ui-sm" style={styles.flex}>
              {part.toolName || m.assistantToolLabel}
            </Text>
            <Badge
              label={
                isFailed
                  ? m.assistantToolStepFailed
                  : isRunning
                    ? m.assistantToolStepRunning
                    : m.assistantToolStepDone
              }
              tone={isFailed ? 'destructive' : isRunning ? 'blue' : 'green'}
            />
          </View>
          {detailText.length > 0 ? (
            <>
              <Button
                testID={`assistant-tool-part-toggle-${toolKey}`}
                label={
                  expanded
                    ? m.assistantToolStepHideDetails
                    : m.assistantToolStepDetails
                }
                size="sm"
                variant="ghost"
                onPress={() => toggleTool(toolKey)}
              />
              {expanded ? (
                <Text variant="small" tone="muted">
                  {detailText}
                </Text>
              ) : null}
            </>
          ) : null}
        </Card>
      );
    }

    // Any unknown part kind degrades safely to plain text and never crashes.
    const unknownText = formatUnknownResultAsPlainText(
      part.text ?? part.output ?? part.input ?? part.type
    );
    if (unknownText.length === 0) return null;
    return (
      <Card
        key={key}
        testID={`assistant-unknown-part-${index}`}
        style={{ gap: 4 }}
      >
        <Badge label={m.assistantUnknownResultLabel} tone="neutral" />
        <Text variant="body-sm">{unknownText}</Text>
      </Card>
    );
  });

  return (
    <View style={{ gap: theme.space['2'] }}>
      {rendered}
      {interrupted ? (
        <AssistantFormattedAnswer
          scopeKey={scopeKey}
          conversationId={conversationId}
          content=""
          isOwnMediaUrl={isOwnMediaUrl}
          locale={locale}
          interrupted
          testID={`assistant-parts-interrupted-${messageId}`}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
