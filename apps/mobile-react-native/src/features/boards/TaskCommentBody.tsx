import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Badge, Button, Text, useTheme } from '../../ui';
import {
  formatImagePlaceholder,
  parseCommentBlocks,
  type CommentInlineToken,
} from './taskHistoryLogic';
import { COMMENT_PARTS, firstParts } from './taskCommentParts';

export interface TaskCommentBodyProps {
  body: string;
  locale: Locale;
  commentId: string;
  onOpenLink?: (url: string) => void;
}

/**
 * Renders a Markdown comment natively without executing HTML or loading
 * remote images. Valid http/https links show their host and open only
 * through `onOpenLink`; unsupported images, tables, links, and HTML are
 * explicitly named rather than dropped. A long comment is drawn in portions.
 */
export function TaskCommentBody({
  body,
  locale,
  commentId,
  onOpenLink,
}: TaskCommentBodyProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const blocks = useMemo(() => parseCommentBlocks(body), [body]);
  const [limit, setLimit] = useState(COMMENT_PARTS);
  const { shown, more } = useMemo(
    () => firstParts(blocks, limit),
    [blocks, limit]
  );

  if (blocks.length === 0) {
    return (
      <Text variant="body-sm" tone="muted">
        {m.taskCollabEmptyCommentContent}
      </Text>
    );
  }

  const renderInlineTokens = (
    tokens: readonly CommentInlineToken[],
    keyPrefix: string,
    muted = false
  ) => {
    const nodes: React.ReactNode[] = [];
    let textBuffer: React.ReactNode[] = [];
    let runIndex = 0;

    const flushText = () => {
      if (textBuffer.length === 0) return;
      nodes.push(
        <Text
          key={`${keyPrefix}-text-${runIndex}`}
          variant="body-sm"
          tone={muted ? 'muted' : 'default'}
        >
          {textBuffer}
        </Text>
      );
      textBuffer = [];
      runIndex += 1;
    };

    tokens.forEach((token, idx) => {
      const tokenKey = `${keyPrefix}-${idx}`;
      switch (token.type) {
        case 'text':
          textBuffer.push(token.text);
          break;
        case 'bold':
          textBuffer.push(
            <Text
              key={tokenKey}
              variant="ui-sm"
              tone={muted ? 'muted' : 'default'}
            >
              {token.text}
            </Text>
          );
          break;
        case 'italic':
          textBuffer.push(
            <Text
              key={tokenKey}
              variant="body-sm"
              tone={muted ? 'muted' : 'default'}
              style={styles.italic}
            >
              {token.text}
            </Text>
          );
          break;
        case 'strike':
          textBuffer.push(
            <Text
              key={tokenKey}
              variant="body-sm"
              tone={muted ? 'muted' : 'default'}
              strikeThrough
            >
              {token.text}
            </Text>
          );
          break;
        case 'code':
          textBuffer.push(
            <Text
              key={tokenKey}
              variant="numeric"
              style={{
                backgroundColor: theme.colors.surfaceSunken,
              }}
            >
              {` ${token.text} `}
            </Text>
          );
          break;
        case 'link': {
          if (token.openable !== null) {
            flushText();
            const openable = token.openable;
            const linkDisplay = `${token.label} (${openable.host})`;
            nodes.push(
              <Pressable
                key={tokenKey}
                testID={`task-comment-link-${commentId}-${keyPrefix}-${idx}`}
                accessibilityRole="link"
                accessibilityLabel={linkDisplay}
                accessibilityState={{ disabled: !onOpenLink }}
                disabled={!onOpenLink}
                onPress={
                  onOpenLink ? () => onOpenLink(openable.href) : undefined
                }
                style={({ pressed }) => [
                  styles.linkPressable,
                  {
                    minHeight: theme.mobile.touchTarget,
                    opacity: !onOpenLink ? 0.6 : pressed ? 0.75 : 1,
                  },
                ]}
              >
                <Text variant="body-sm" tone="blue" style={styles.underline}>
                  {linkDisplay}
                </Text>
              </Pressable>
            );
          } else {
            textBuffer.push(`${token.label} (${m.taskCollabUnsupportedLink})`);
          }
          break;
        }
        case 'image':
          flushText();
          nodes.push(
            <Badge
              key={tokenKey}
              testID={`task-comment-image-${commentId}-${keyPrefix}-${idx}`}
              label={formatImagePlaceholder(token.alt, locale)}
              tone="gray"
              calm
            />
          );
          break;
        case 'html':
          flushText();
          nodes.push(
            <Badge
              key={tokenKey}
              testID={`task-comment-html-${commentId}-${keyPrefix}-${idx}`}
              label={m.taskCollabUnsupportedHtml}
              tone="orange"
              calm
            />
          );
          break;
      }
    });

    flushText();
    return <View style={{ gap: theme.space['1'] }}>{nodes}</View>;
  };

  return (
    <View style={{ gap: theme.space['1.5'] }}>
      {shown.map((block, blockIndex) => {
        const keyPrefix = `b${blockIndex}`;
        switch (block.type) {
          case 'heading':
            return (
              <Text key={keyPrefix} variant="ui">
                {block.text}
              </Text>
            );
          case 'paragraph':
            return (
              <View key={keyPrefix}>
                {renderInlineTokens(block.tokens, keyPrefix)}
              </View>
            );
          case 'quote':
            return (
              <View
                key={keyPrefix}
                style={[
                  styles.quote,
                  {
                    borderLeftColor: theme.colors.borderStrong,
                    paddingLeft: theme.space['3'],
                  },
                ]}
              >
                {renderInlineTokens(block.tokens, keyPrefix, true)}
              </View>
            );
          case 'listItem':
            return (
              <View
                key={keyPrefix}
                style={[styles.listRow, { gap: theme.space['2'] }]}
              >
                <Text variant="body-sm" tone="muted">
                  {block.marker}
                </Text>
                <View style={styles.flex}>
                  {renderInlineTokens(block.tokens, keyPrefix)}
                </View>
              </View>
            );
          case 'codeBlock':
            return (
              <View
                key={keyPrefix}
                style={{
                  backgroundColor: theme.colors.surfaceSunken,
                  borderRadius: theme.radius.md,
                  padding: theme.space['2'],
                }}
              >
                <Text variant="numeric">{block.text}</Text>
              </View>
            );
          case 'unsupportedTable':
            return (
              <View
                key={keyPrefix}
                testID={`task-comment-table-${commentId}-${blockIndex}`}
                style={{
                  backgroundColor: theme.colors.surfaceSunken,
                  borderRadius: theme.radius.md,
                  padding: theme.space['2'],
                  gap: theme.space['1'],
                }}
              >
                <Badge label={m.taskCollabUnsupportedTable} tone="gray" calm />
                <Text variant="body-sm" tone="muted">
                  {block.rawText}
                </Text>
              </View>
            );
          case 'unsupportedHtml':
            return (
              <View
                key={keyPrefix}
                testID={`task-comment-html-block-${commentId}-${blockIndex}`}
                style={{
                  backgroundColor: theme.colors.surfaceSunken,
                  borderRadius: theme.radius.md,
                  padding: theme.space['2'],
                  gap: theme.space['1'],
                }}
              >
                <Badge label={m.taskCollabUnsupportedHtml} tone="orange" calm />
                <Text variant="body-sm" tone="muted">
                  {block.rawText}
                </Text>
              </View>
            );
        }
      })}
      {more ? (
        <Button
          testID={`task-comment-more-${commentId}`}
          label={m.commonShowMore}
          variant="ghost"
          size="sm"
          style={styles.more}
          onPress={() => setLimit((count) => count + COMMENT_PARTS)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  italic: {
    fontStyle: 'italic',
  },
  underline: {
    textDecorationLine: 'underline',
  },
  linkPressable: {
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  more: {
    alignSelf: 'flex-start',
  },
  quote: {
    borderLeftWidth: 3,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
});
