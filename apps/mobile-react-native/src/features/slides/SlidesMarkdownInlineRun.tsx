import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Text, useTheme } from '../../ui';
import type { SlidesImageSourceResolver } from './editTypes';
import { parseHttpsSlideUrl } from './slidesDeckLogic';
import type { MarkdownInlineToken } from './slidesMarkdownParser';

export type SlideInlineTextVariant =
  | 'title'
  | 'heading'
  | 'body-lg'
  | 'body'
  | 'body-sm'
  | 'ui'
  | 'ui-sm'
  | 'small';

export interface SlidesMarkdownInlineRunProps {
  tokens: readonly MarkdownInlineToken[];
  variant: SlideInlineTextVariant;
  tone?: 'default' | 'muted';
  compact: boolean;
  interactive: boolean;
  onOpenLink?: (url: string) => void;
  resolveImageSource?: SlidesImageSourceResolver;
}

function formatLinkDisplay(label: string, host: string): string {
  const trimmed = label.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === host.toLowerCase()) {
    return host;
  }
  return `${trimmed} (${host})`;
}

/**
 * Renders parsed Markdown inline tokens as plain drawn React Native text.
 * Links require `https` via `parseHttpsSlideUrl`, display their host, and only
 * invoke `onOpenLink`. Pictures render an `Image` only when `resolveImageSource`
 * returns a verified `https` URI; otherwise they draw their alt text.
 */
export function SlidesMarkdownInlineRun({
  tokens,
  variant,
  tone = 'default',
  compact,
  interactive,
  onOpenLink,
  resolveImageSource,
}: SlidesMarkdownInlineRunProps) {
  const theme = useTheme();

  const segments: Array<
    | { readonly kind: 'text'; readonly items: MarkdownInlineToken[] }
    | { readonly kind: 'image'; readonly uri: string; readonly alt: string }
  > = [];

  for (const token of tokens) {
    if (token.type === 'image' && !compact && resolveImageSource) {
      const candidate = resolveImageSource(token.src);
      const verified = candidate ? parseHttpsSlideUrl(candidate.uri) : null;
      if (verified) {
        segments.push({
          kind: 'image',
          uri: verified.href,
          alt: token.alt,
        });
        continue;
      }
    }
    const last = segments[segments.length - 1];
    if (last && last.kind === 'text') {
      last.items.push(token);
    } else {
      segments.push({ kind: 'text', items: [token] });
    }
  }

  return (
    <View style={styles.inlineGroup}>
      {segments.map((segment, segIdx) => {
        if (segment.kind === 'image') {
          return (
            <Image
              key={`img-${segIdx}`}
              testID="slides-preview-image"
              source={{ uri: segment.uri }}
              accessibilityLabel={segment.alt}
              resizeMode="contain"
              style={[styles.slideImage, { borderRadius: theme.radius.sm }]}
            />
          );
        }

        return (
          <Text
            key={`txt-${segIdx}`}
            variant={variant}
            tone={tone}
            selectable={interactive && !compact}
          >
            {segment.items.map((token, idx) => {
              switch (token.type) {
                case 'text':
                  return (
                    <React.Fragment key={idx}>{token.text}</React.Fragment>
                  );
                case 'strong':
                  return (
                    <Text
                      key={idx}
                      variant={variant}
                      tone={tone}
                      style={styles.bold}
                    >
                      {token.text}
                    </Text>
                  );
                case 'em':
                  return (
                    <Text
                      key={idx}
                      variant={variant}
                      tone={tone}
                      style={styles.italic}
                    >
                      {token.text}
                    </Text>
                  );
                case 'strongEm':
                  return (
                    <Text
                      key={idx}
                      variant={variant}
                      tone={tone}
                      style={[styles.bold, styles.italic]}
                    >
                      {token.text}
                    </Text>
                  );
                case 'strike':
                  return (
                    <Text key={idx} variant={variant} tone={tone} strikeThrough>
                      {token.text}
                    </Text>
                  );
                case 'code':
                  return (
                    <Text
                      key={idx}
                      variant={compact ? 'small' : 'numeric'}
                      tone={tone}
                      style={{ backgroundColor: theme.colors.surfaceSunken }}
                    >
                      {token.text}
                    </Text>
                  );
                case 'image':
                  return <React.Fragment key={idx}>{token.alt}</React.Fragment>;
                case 'link': {
                  const parsed = parseHttpsSlideUrl(token.url);
                  if (!parsed) {
                    return (
                      <React.Fragment key={idx}>
                        {token.label || token.url}
                      </React.Fragment>
                    );
                  }
                  const display = formatLinkDisplay(token.label, parsed.host);
                  const canOpen =
                    interactive && !compact && Boolean(onOpenLink);
                  return (
                    <Text
                      key={idx}
                      testID={compact ? undefined : 'slides-preview-link'}
                      variant={variant}
                      tone="primary"
                      accessibilityRole={canOpen ? 'link' : undefined}
                      accessibilityLabel={display}
                      onPress={
                        canOpen ? () => onOpenLink?.(parsed.href) : undefined
                      }
                      style={styles.link}
                    >
                      {display}
                    </Text>
                  );
                }
              }
            })}
          </Text>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  inlineGroup: {
    gap: 4,
  },
  bold: {
    fontWeight: '700',
  },
  italic: {
    fontStyle: 'italic',
  },
  link: {
    textDecorationLine: 'underline',
  },
  slideImage: {
    width: '100%',
    height: 112,
  },
});
