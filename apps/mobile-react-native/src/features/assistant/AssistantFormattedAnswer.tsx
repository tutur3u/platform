import React, { useEffect, useMemo, useState } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  IconButton,
  Sheet,
  Text,
  useTheme,
  type TextTone,
} from '../../ui';
import {
  formatCheckedLinkLabel,
  parseChatMarkdown,
} from '../chat/chatMarkdownParser';
import type {
  ChatMarkdownBlock,
  ChatMarkdownInline,
} from '../chat/threadTypes';
import type { SafeToolLink } from './chatTypes';
import { resolveSafeToolUrl } from './toolUrl';

export {
  AssistantGeneratedImageCard,
  AssistantSourceLinkItem,
  type AssistantGeneratedImageCardProps,
  type AssistantSourceLinkItemProps,
} from './AssistantMediaAndSources';

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

const COLLAPSE_CHAR_THRESHOLD = 280;

type AnswerSegment =
  | { readonly kind: 'markdown'; readonly text: string }
  | { readonly kind: 'image'; readonly alt: string; readonly uri: string };

function checkOwnMedia(
  rawUrl: string,
  isOwnMediaUrl: ((url: string) => boolean) | undefined
): SafeToolLink | null {
  if (typeof isOwnMediaUrl !== 'function') return null;
  const safe = resolveSafeToolUrl(rawUrl);
  if (!safe) return null;
  return isOwnMediaUrl(safe.href) === true ? safe : null;
}

/**
 * Splits markdown content around `![alt](url)` tokens outside fenced/inline
 * code. Only images approved by both `resolveSafeToolUrl` and `isOwnMediaUrl`
 * become `image` segments; all others stay in markdown so `parseChatMarkdown`
 * renders their plain alt text without loading any remote resource.
 */
function splitOwnMarkdownImages(
  content: string,
  isOwnMediaUrl: ((url: string) => boolean) | undefined
): readonly AnswerSegment[] {
  if (!content.includes('![')) {
    return [{ kind: 'markdown', text: content }];
  }
  const segments: AnswerSegment[] = [];
  let buffer = '';
  let i = 0;
  let inFence = false;
  let inInlineCode = false;

  const flushBuffer = () => {
    if (buffer.length > 0) {
      segments.push({ kind: 'markdown', text: buffer });
      buffer = '';
    }
  };

  while (i < content.length) {
    const atLineStart = i === 0 || content[i - 1] === '\n';
    if (!inInlineCode && atLineStart && content.startsWith('```', i)) {
      inFence = !inFence;
      buffer += '```';
      i += 3;
      continue;
    }
    if (!inFence && content[i] === '`') {
      inInlineCode = !inInlineCode;
      buffer += '`';
      i += 1;
      continue;
    }
    if (
      !inFence &&
      !inInlineCode &&
      content[i] === '!' &&
      content[i + 1] === '['
    ) {
      const closeBracket = content.indexOf(']', i + 2);
      if (closeBracket !== -1 && content[closeBracket + 1] === '(') {
        const closeParen = content.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          const alt = content.slice(i + 2, closeBracket).trim();
          const rawUrl = content.slice(closeBracket + 2, closeParen).trim();
          const allowed = checkOwnMedia(rawUrl, isOwnMediaUrl);
          if (allowed) {
            flushBuffer();
            segments.push({
              kind: 'image',
              alt: alt || allowed.host,
              uri: allowed.href,
            });
            i = closeParen + 1;
            continue;
          }
        }
      }
    }
    buffer += content[i]!;
    i += 1;
  }
  flushBuffer();
  return segments;
}

function OwnMarkdownImage({
  uri,
  alt,
  testID,
}: {
  uri: string;
  alt: string;
  testID: string;
}) {
  const theme = useTheme();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [uri]);

  if (failed) {
    return (
      <Text testID={`${testID}-fallback`} variant="body-sm" tone="muted">
        {alt}
      </Text>
    );
  }

  return (
    <Image
      testID={testID}
      source={{ uri }}
      accessibilityLabel={alt}
      resizeMode="contain"
      onError={() => setFailed(true)}
      style={[
        styles.markdownImage,
        {
          borderRadius: theme.radius.md,
          backgroundColor: theme.colors.surfaceSunken,
        },
      ]}
    />
  );
}

export interface AssistantFormattedAnswerProps {
  /** Required account + workspace key; resets expand/fullscreen state when changed. */
  scopeKey: string;
  conversationId?: string | null;
  content: string;
  /** Required host check; returns true only for URLs belonging to our own server or file storage. */
  isOwnMediaUrl: (url: string) => boolean;
  locale?: Locale;
  tone?: TextTone;
  /** When true (user messages), long text collapses behind "See more". */
  collapsible?: boolean;
  /** True when a streaming reply stopped halfway; keeps partial text readable and says so. */
  interrupted?: boolean;
  onRequestOpenLink?: (link: SafeToolLink) => void;
  testID?: string;
}

/**
 * Formats Mira answers using the shared `chatMarkdownParser` from `chat-thread`
 * while enforcing Mira's stricter safety contract:
 * - Untrusted plain data only (no HTML, no WebView, no script execution).
 * - Links must pass `resolveSafeToolUrl` (HTTPS only, never loopback/private/local),
 *   always display their real host, and open only through `onRequestOpenLink`.
 * - Mermaid fences render as safe plain-text diagram cards with fullscreen inspection.
 * - Interrupted streaming answers remain readable with a clear stopped notice.
 */
export function AssistantFormattedAnswer({
  scopeKey,
  conversationId = null,
  content,
  isOwnMediaUrl,
  locale = 'en',
  tone = 'default',
  collapsible = false,
  interrupted = false,
  onRequestOpenLink,
  testID = 'assistant-formatted-answer',
}: AssistantFormattedAnswerProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [expanded, setExpanded] = useState(false);
  const [fullscreenMermaid, setFullscreenMermaid] = useState<string | null>(
    null
  );

  useEffect(() => {
    setExpanded(false);
    setFullscreenMermaid(null);
  }, [scopeKey, conversationId, content]);

  const segments = useMemo(
    () => splitOwnMarkdownImages(content, isOwnMediaUrl),
    [content, isOwnMediaUrl]
  );
  const renderedSegments = useMemo(
    () =>
      segments.map((seg) =>
        seg.kind === 'markdown'
          ? { kind: 'markdown' as const, blocks: parseChatMarkdown(seg.text) }
          : seg
      ),
    [segments]
  );
  const hasAnyContent = renderedSegments.some(
    (seg) => seg.kind === 'image' || seg.blocks.length > 0
  );
  const shouldCollapse =
    collapsible &&
    !expanded &&
    (content.length > COLLAPSE_CHAR_THRESHOLD ||
      content.split('\n').length > 4);

  if (!hasAnyContent && !interrupted) return null;

  const renderInline = (
    nodes: readonly ChatMarkdownInline[],
    keyPrefix: string
  ): React.ReactNode =>
    nodes.map((node, idx) => {
      const key = `${keyPrefix}-${idx}`;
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
        case 'link': {
          // Enforce HTTPS-only & non-local host validation via `resolveSafeToolUrl`.
          const safeLink = resolveSafeToolUrl(node.link.href);
          if (!safeLink) {
            return (
              <React.Fragment key={key}>{node.link.visibleText}</React.Fragment>
            );
          }
          const checkedForDisplay = {
            ...node.link,
            host: safeLink.host,
            displayHost: safeLink.host,
            href: safeLink.href,
          };
          const label = formatCheckedLinkLabel(checkedForDisplay);
          const a11y = formatMessage(
            m.chatLinkOpenHost,
            { host: safeLink.host },
            locale
          );
          return (
            <Text
              key={key}
              testID={`${testID}-link-${key}`}
              variant="body"
              tone={node.link.mismatchedHost ? 'orange' : 'blue'}
              accessibilityRole={onRequestOpenLink ? 'link' : undefined}
              accessibilityLabel={a11y}
              onPress={
                onRequestOpenLink
                  ? () => onRequestOpenLink(safeLink)
                  : undefined
              }
              style={styles.link}
            >
              {label}
            </Text>
          );
        }
      }
    });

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
      case 'codeBlock': {
        const isMermaid = block.language?.toLowerCase() === 'mermaid';
        if (isMermaid) {
          return (
            <Card
              key={key}
              testID={`${testID}-mermaid-${index}`}
              style={{
                backgroundColor: theme.colors.surfaceSunken,
                gap: theme.space['2'],
              }}
            >
              <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                <View style={[styles.row, { gap: theme.space['1.5'] }]}>
                  <Badge label={m.assistantMermaidDiagramLabel} tone="teal" />
                  <Text variant="small" tone="muted">
                    {m.assistantMermaidPlainNotice}
                  </Text>
                </View>
                <IconButton
                  testID={`${testID}-mermaid-expand-${index}`}
                  icon="expand-outline"
                  size={18}
                  accessibilityLabel={m.assistantEnterFullscreenAction}
                  onPress={() => setFullscreenMermaid(block.code)}
                />
              </View>
              <Text variant="body-sm" style={styles.monoText}>
                {block.code}
              </Text>
            </Card>
          );
        }
        return (
          <View
            key={key}
            testID={`${testID}-code-${index}`}
            style={[
              styles.codeBlock,
              {
                backgroundColor: theme.colors.surfaceSunken,
                borderColor: theme.colors.border,
                borderRadius: theme.radius.sm,
                padding: theme.space['2'],
                gap: theme.space['1'],
              },
            ]}
          >
            {block.language ? (
              <Text variant="small" tone="muted">
                {block.language}
              </Text>
            ) : null}
            <Text variant="body-sm" tone="default" style={styles.monoText}>
              {block.code}
            </Text>
          </View>
        );
      }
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
            {block.lines.map((lineNodes, lineIdx) => (
              <Text key={`${key}-q-${lineIdx}`} variant="body" tone="muted">
                {renderInline(lineNodes, `${key}-q-${lineIdx}`)}
              </Text>
            ))}
          </View>
        );
      case 'list':
        return (
          <View key={key} style={{ gap: theme.space['1'] }}>
            {block.items.map((item, itemIdx) => (
              <View
                key={`${key}-li-${itemIdx}`}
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
                <Text variant="body" tone={tone} style={styles.flex}>
                  {renderInline(item.children, `${key}-li-${itemIdx}`)}
                </Text>
              </View>
            ))}
          </View>
        );
    }
  };

  return (
    <View testID={testID} style={{ gap: theme.space['2'] }}>
      {shouldCollapse ? (
        <View style={{ gap: theme.space['1'] }}>
          <Text variant="body" tone={tone} numberOfLines={4}>
            {content}
          </Text>
          <Button
            testID={`${testID}-see-more`}
            label={m.assistantSeeMoreLabel}
            size="sm"
            variant="ghost"
            onPress={() => setExpanded(true)}
          />
        </View>
      ) : (
        <View style={{ gap: theme.space['1.5'] }}>
          {renderedSegments.map((seg, segIdx) =>
            seg.kind === 'image' ? (
              <OwnMarkdownImage
                key={`img-${segIdx}`}
                uri={seg.uri}
                alt={seg.alt}
                testID={`${testID}-image-${segIdx}`}
              />
            ) : (
              <React.Fragment key={`md-${segIdx}`}>
                {seg.blocks.map(renderBlock)}
              </React.Fragment>
            )
          )}
          {collapsible && expanded ? (
            <Button
              testID={`${testID}-see-less`}
              label={m.assistantSeeLessLabel}
              size="sm"
              variant="ghost"
              onPress={() => setExpanded(false)}
            />
          ) : null}
        </View>
      )}

      {interrupted ? (
        <Banner
          testID={`${testID}-interrupted`}
          title={m.assistantReplyFailedInterrupted}
          description={m.assistantStreamStoppedNotice}
          tone="warning"
        />
      ) : null}

      <Sheet
        visible={fullscreenMermaid !== null}
        onClose={() => setFullscreenMermaid(null)}
        title={m.assistantMermaidDiagramLabel}
        closeLabel={m.assistantExitFullscreenAction}
        testID="assistant-mermaid-fullscreen-sheet"
      >
        {fullscreenMermaid !== null ? (
          <View style={{ gap: theme.space['2'] }}>
            <Text variant="small" tone="muted">
              {m.assistantMermaidPlainNotice}
            </Text>
            <View
              style={[
                styles.codeBlock,
                {
                  backgroundColor: theme.colors.surfaceSunken,
                  borderColor: theme.colors.border,
                  borderRadius: theme.radius.sm,
                  padding: theme.space['3'],
                },
              ]}
            >
              <Text variant="body-sm" style={styles.monoText}>
                {fullscreenMermaid}
              </Text>
            </View>
          </View>
        ) : null}
      </Sheet>
    </View>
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
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  inlineCode: { fontFamily: MONO_FONT },
  monoText: { fontFamily: MONO_FONT },
  link: { textDecorationLine: 'underline' },
  codeBlock: { borderWidth: 1 },
  blockquote: { borderLeftWidth: 2 },
  listRow: { flexDirection: 'row', alignItems: 'flex-start' },
  listMarker: { minWidth: 16 },
  markdownImage: { width: '100%', height: 220 },
});
