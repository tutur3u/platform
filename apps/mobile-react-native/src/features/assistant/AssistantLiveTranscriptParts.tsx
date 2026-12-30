import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Badge, Button, Text, useTheme } from '../../ui';
import {
  extractSafeLinkFromToolOutput,
  extractSafeLinksFromPlainText,
  formatPlainToolSummary,
} from './callChatTranscript';
import type {
  AssistantLiveTranscriptEntry,
  SafeToolLink,
} from './callChatTypes';
import { resolveSafeToolUrl } from './toolUrl';

export function SafeLinkChipList({
  links,
  prefix,
  locale,
  onRequestOpen,
}: {
  readonly links: readonly SafeToolLink[];
  readonly prefix: string;
  readonly locale: Locale;
  readonly onRequestOpen?: (link: SafeToolLink) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  if (links.length === 0 || !onRequestOpen) return null;

  return (
    <View style={{ gap: theme.space['1.5'] }}>
      {links.map((link, index) => (
        <View
          key={`${prefix}-${link.href}`}
          style={[
            styles.linkRow,
            {
              backgroundColor: theme.colors.surfaceSunken,
              borderColor: theme.colors.border,
              borderRadius: theme.radius.md,
              paddingHorizontal: theme.space['2'] + theme.space['0.5'],
              paddingVertical: theme.space['1.5'],
              gap: theme.space['2'],
            },
          ]}
        >
          <Text
            testID={`${prefix}-host-${index}`}
            variant="small"
            tone="muted"
            numberOfLines={1}
            style={styles.flex}
          >
            {link.host}
          </Text>
          <Button
            testID={`${prefix}-open-${index}`}
            label={m.commonOpen}
            icon="open-outline"
            size="sm"
            variant="outline"
            onPress={() => onRequestOpen(link)}
          />
        </View>
      ))}
    </View>
  );
}

export interface AssistantLiveTranscriptPartsProps {
  readonly entry: AssistantLiveTranscriptEntry;
  readonly locale: Locale;
  readonly expandedReasoning: readonly string[];
  readonly expandedTools: readonly string[];
  readonly onToggleReasoning: (key: string) => void;
  readonly onToggleTool: (key: string) => void;
  readonly onRequestOpenLink?: (link: SafeToolLink) => void;
}

/**
 * Renders ordered assistant transcript parts strictly as untrusted plain data.
 * Links are validated via `resolveSafeToolUrl` and require explicit tap + host
 * confirmation before opening.
 */
export function AssistantLiveTranscriptParts({
  entry,
  locale,
  expandedReasoning,
  expandedTools,
  onToggleReasoning,
  onToggleTool,
  onRequestOpenLink,
}: AssistantLiveTranscriptPartsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const reasoningText = entry.parts
    .filter(
      (part) => part.type === 'reasoning' && typeof part.text === 'string'
    )
    .map((part) => (part.text ?? '').trim())
    .filter((text) => text.length > 0)
    .join('\n\n');

  let showedReasoning = false;
  const reasoningKey = `${entry.key}:reasoning`;

  return (
    <View style={{ gap: theme.space['2'] }}>
      {entry.parts.map((part, index) => {
        const partKey = `${entry.key}-part-${index}`;

        if (part.type === 'step-start') {
          return null;
        }

        if (part.type === 'reasoning') {
          if (showedReasoning || reasoningText.length === 0) return null;
          showedReasoning = true;
          const open = expandedReasoning.includes(reasoningKey);
          return (
            <View key={partKey} style={{ gap: theme.space['1'] }}>
              <Button
                testID={`live-transcript-reasoning-toggle-${entry.id}`}
                label={
                  open ? m.assistantSeeLessLabel : m.assistantThinkingStatus
                }
                size="sm"
                variant="ghost"
                onPress={() => onToggleReasoning(reasoningKey)}
              />
              {open ? (
                <Text variant="small" tone="muted" selectable>
                  {reasoningText}
                </Text>
              ) : null}
            </View>
          );
        }

        if (part.type === 'text') {
          const text = (part.text ?? '').trim();
          if (text.length === 0) return null;
          const links = extractSafeLinksFromPlainText(text);
          return (
            <View key={partKey} style={{ gap: theme.space['1.5'] }}>
              <Text variant="body" selectable>
                {text}
              </Text>
              <SafeLinkChipList
                links={links}
                prefix={`live-transcript-link-${entry.id}-${index}`}
                locale={locale}
                onRequestOpen={onRequestOpenLink}
              />
            </View>
          );
        }

        if (part.type === 'source-url') {
          const safeLink = part.url ? resolveSafeToolUrl(part.url) : null;
          const title = (part.title ?? '').trim();
          if (!safeLink) {
            if (title.length === 0) return null;
            return (
              <Text key={partKey} variant="body-sm" tone="muted">
                {title}
              </Text>
            );
          }
          return (
            <View
              key={partKey}
              testID={`live-transcript-source-${entry.id}-${index}`}
              style={[
                styles.linkRow,
                {
                  backgroundColor: theme.colors.surfaceSunken,
                  borderColor: theme.colors.border,
                  borderRadius: theme.radius.md,
                  paddingHorizontal: theme.space['2'] + theme.space['0.5'],
                  paddingVertical: theme.space['1.5'],
                  gap: theme.space['2'],
                },
              ]}
            >
              <View style={styles.flex}>
                {title.length > 0 ? (
                  <Text variant="ui-sm" numberOfLines={1}>
                    {title}
                  </Text>
                ) : null}
                <Text
                  testID={`live-transcript-source-host-${entry.id}-${index}`}
                  variant="small"
                  tone="muted"
                  numberOfLines={1}
                >
                  {safeLink.host}
                </Text>
              </View>
              {onRequestOpenLink ? (
                <Button
                  testID={`live-transcript-source-open-${entry.id}-${index}`}
                  label={m.commonOpen}
                  icon="open-outline"
                  size="sm"
                  variant="outline"
                  onPress={() => onRequestOpenLink(safeLink)}
                />
              ) : null}
            </View>
          );
        }

        if (part.type === 'dynamic-tool') {
          const toolKey = `${entry.key}:tool:${part.toolCallId ?? index}`;
          const expanded = expandedTools.includes(toolKey);
          const isFailed =
            part.state === 'output-error' || part.state === 'error';
          const isRunning =
            part.state === 'input-streaming' ||
            part.state === 'input-available';
          const summary = formatPlainToolSummary(part.output ?? part.input);
          const toolLink = extractSafeLinkFromToolOutput(part.output);

          return (
            <View
              key={partKey}
              testID={`live-transcript-tool-${entry.id}-${index}`}
              style={[
                styles.toolBox,
                {
                  backgroundColor: theme.colors.surfaceSunken,
                  borderColor: theme.colors.border,
                  borderRadius: theme.radius.md,
                  padding: theme.space['2'] + theme.space['0.5'],
                  gap: theme.space['1.5'],
                },
              ]}
            >
              <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                <Text variant="ui-sm" style={styles.flex} numberOfLines={1}>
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
              {summary.length > 0 ? (
                <View style={{ gap: theme.space['1'] }}>
                  <Button
                    testID={`live-transcript-tool-toggle-${entry.id}-${index}`}
                    label={
                      expanded
                        ? m.assistantToolStepHideDetails
                        : m.assistantToolStepDetails
                    }
                    size="sm"
                    variant="ghost"
                    onPress={() => onToggleTool(toolKey)}
                  />
                  {expanded ? (
                    <Text variant="small" tone="muted" selectable>
                      {summary}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              {toolLink ? (
                <SafeLinkChipList
                  links={[toolLink]}
                  prefix={`live-transcript-tool-link-${entry.id}-${index}`}
                  locale={locale}
                  onRequestOpen={onRequestOpenLink}
                />
              ) : null}
            </View>
          );
        }

        const fallback = formatPlainToolSummary(
          part.text ?? part.output ?? part.input ?? part.type
        );
        if (fallback.length === 0) return null;
        return (
          <Text key={partKey} variant="body-sm" tone="muted" selectable>
            {fallback}
          </Text>
        );
      })}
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
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
  },
  toolBox: {
    borderWidth: 1,
  },
});
