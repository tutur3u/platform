import React, { useMemo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Text, useTheme, type TextTone } from '../../ui';
import {
  formatCheckedLinkLabel,
  parseChatMarkdown,
} from './chatMarkdownParser';
import type {
  ChatCheckedLink,
  ChatMarkdownBlock,
  ChatMarkdownInline,
  ChatOpenLinkHandler,
} from './threadTypes';

export interface ChatFormattedTextProps {
  readonly content: string;
  readonly externalChat?: boolean;
  readonly tone?: TextTone;
  readonly onOpenLink?: ChatOpenLinkHandler;
  readonly locale?: Locale;
  readonly testID?: string;
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export const ChatFormattedText = React.memo(function ChatFormattedText({
  content,
  externalChat = false,
  tone = 'default',
  onOpenLink,
  locale = 'en',
  testID,
}: ChatFormattedTextProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const blocks = useMemo(
    () => parseChatMarkdown(content, { externalChat }),
    [content, externalChat]
  );

  if (blocks.length === 0) return null;

  const renderInline = (
    nodes: readonly ChatMarkdownInline[],
    keyPrefix: string
  ): React.ReactNode =>
    nodes.map((node, index) => {
      const key = `${keyPrefix}-${index}`;
      switch (node.type) {
        case 'text':
          return <React.Fragment key={key}>{node.text}</React.Fragment>;
        case 'bold':
          return (
            <Text key={key} variant="body" tone={tone} style={styles.bold}>
              {renderInline(node.children, key)}
            </Text>
          );
        case 'italic':
          return (
            <Text key={key} variant="body" tone={tone} style={styles.italic}>
              {renderInline(node.children, key)}
            </Text>
          );
        case 'strike':
          return (
            <Text key={key} variant="body" tone={tone} strikeThrough>
              {renderInline(node.children, key)}
            </Text>
          );
        case 'code':
          return (
            <Text
              key={key}
              variant="body-sm"
              tone={tone}
              style={[
                styles.inlineCode,
                { backgroundColor: theme.colors.surfaceSunken },
              ]}
            >
              {node.code}
            </Text>
          );
        case 'link':
          return renderLinkNode(node.link, key);
      }
    });

  const renderLinkNode = (link: ChatCheckedLink, key: string) => {
    const label = formatCheckedLinkLabel(link);
    const a11yLabel = formatMessage(
      m.chatLinkOpenHost,
      { host: link.displayHost },
      locale
    );
    const linkTone: TextTone = link.mismatchedHost ? 'orange' : 'blue';

    return (
      <Text
        key={key}
        testID={testID ? `${testID}-link-${key}` : undefined}
        variant="body"
        tone={linkTone}
        accessibilityRole={onOpenLink ? 'link' : undefined}
        accessibilityLabel={a11yLabel}
        onPress={
          onOpenLink
            ? () => {
                void onOpenLink(link.href, link.host);
              }
            : undefined
        }
        style={styles.link}
      >
        {label}
      </Text>
    );
  };

  const renderBlock = (block: ChatMarkdownBlock, index: number) => {
    const key = `b-${index}`;
    switch (block.type) {
      case 'paragraph':
        return (
          <Text key={key} variant="body" tone={tone}>
            {renderInline(block.children, key)}
          </Text>
        );
      case 'heading':
        return (
          <Text
            key={key}
            variant={block.level <= 2 ? 'heading' : 'ui'}
            tone={tone}
          >
            {renderInline(block.children, key)}
          </Text>
        );
      case 'codeBlock':
        return (
          <View
            key={key}
            testID={testID ? `${testID}-codeblock-${index}` : undefined}
            style={[
              styles.codeBlock,
              {
                backgroundColor: theme.colors.surfaceSunken,
                borderColor: theme.colors.border,
                borderRadius: theme.radius.sm,
                padding: theme.space['2'],
              },
            ]}
          >
            <Text variant="body-sm" tone="default" style={styles.codeBlockText}>
              {block.code}
            </Text>
          </View>
        );
      case 'blockquote':
        return (
          <View
            key={key}
            style={[
              styles.blockquote,
              {
                borderLeftColor: theme.colors.borderStrong,
                paddingLeft: theme.space['2'],
                gap: theme.space['1'],
              },
            ]}
          >
            {block.lines.map((lineNodes, lineIndex) => (
              <Text key={`${key}-q-${lineIndex}`} variant="body" tone="muted">
                {renderInline(lineNodes, `${key}-q-${lineIndex}`)}
              </Text>
            ))}
          </View>
        );
      case 'list':
        return (
          <View key={key} style={{ gap: theme.space['1'] }}>
            {block.items.map((item, itemIndex) => (
              <View
                key={`${key}-li-${itemIndex}`}
                style={[
                  styles.listRow,
                  {
                    paddingLeft: item.depth * theme.space['4'],
                    gap: theme.space['1.5'],
                  },
                ]}
              >
                <Text variant="body" tone={tone} style={styles.listMarker}>
                  {item.marker}
                </Text>
                <Text variant="body" tone={tone} style={styles.listBody}>
                  {renderInline(item.children, `${key}-li-${itemIndex}`)}
                </Text>
              </View>
            ))}
          </View>
        );
    }
  };

  return (
    <View testID={testID} style={{ gap: theme.space['1.5'] }}>
      {blocks.map(renderBlock)}
    </View>
  );
});

const styles = StyleSheet.create({
  bold: {
    fontWeight: '700',
  },
  italic: {
    fontStyle: 'italic',
  },
  inlineCode: {
    fontFamily: MONO_FONT,
  },
  link: {
    textDecorationLine: 'underline',
  },
  codeBlock: {
    borderWidth: 1,
  },
  codeBlockText: {
    fontFamily: MONO_FONT,
  },
  blockquote: {
    borderLeftWidth: 2,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  listMarker: {
    minWidth: 16,
  },
  listBody: {
    flex: 1,
  },
});
