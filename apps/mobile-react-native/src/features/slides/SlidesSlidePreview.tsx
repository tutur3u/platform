import React, { useMemo } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text, useTheme } from '../../ui';
import type {
  SlidesImageSourceResolver,
  SlidesMarkdownSlide,
} from './editTypes';
import {
  SlidesMarkdownInlineRun,
  type SlideInlineTextVariant,
} from './SlidesMarkdownInlineRun';
import {
  parseSlideMarkdownBlocks,
  type MarkdownBlock,
} from './slidesMarkdownParser';

export interface SlidesSlidePreviewProps {
  slide: SlidesMarkdownSlide | null;
  /** Draws card surface, border, and rounded corners. */
  framed?: boolean;
  /** Compact thumbnail mode: smaller typography, never interactive, images as alt text. */
  compact?: boolean;
  /** Allows tapping verified https links via `onOpenLink` and text selection. */
  interactive?: boolean;
  emptyLabel?: string;
  onOpenLink?: (url: string) => void;
  resolveImageSource?: SlidesImageSourceResolver;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

function headingVariant(
  level: 1 | 2 | 3 | 4 | 5 | 6,
  compact: boolean
): SlideInlineTextVariant {
  if (compact) {
    return level <= 2 ? 'ui-sm' : 'small';
  }
  switch (level) {
    case 1:
      return 'title';
    case 2:
      return 'heading';
    case 3:
      return 'body-lg';
    case 4:
      return 'ui';
    default:
      return 'ui-sm';
  }
}

export function SlidesSlidePreview({
  slide,
  framed = true,
  compact = false,
  interactive = false,
  emptyLabel,
  onOpenLink,
  resolveImageSource,
  testID,
  style,
}: SlidesSlidePreviewProps) {
  const theme = useTheme();
  const blocks = useMemo<readonly MarkdownBlock[]>(
    () => (slide ? parseSlideMarkdownBlocks(slide.markdown) : []),
    [slide]
  );

  const bodyVariant: SlideInlineTextVariant = compact ? 'small' : 'body-sm';

  return (
    <View
      testID={testID}
      style={[
        styles.frame,
        {
          backgroundColor: theme.colors.surface,
          borderRadius: framed ? theme.radius.md : 0,
          borderWidth: framed ? 1 : 0,
          borderColor: framed ? theme.colors.border : 'transparent',
          padding: compact ? theme.space['2'] : theme.space['4'],
        },
        style,
      ]}
    >
      {blocks.length === 0 ? (
        emptyLabel && !compact ? (
          <Text variant="body-sm" tone="muted" align="center">
            {emptyLabel}
          </Text>
        ) : null
      ) : (
        <View style={{ gap: compact ? theme.space['1'] : theme.space['2'] }}>
          {blocks.map((block, idx) => {
            switch (block.type) {
              case 'heading':
                return (
                  <SlidesMarkdownInlineRun
                    key={idx}
                    tokens={block.inlines}
                    variant={headingVariant(block.level, compact)}
                    compact={compact}
                    interactive={interactive}
                    onOpenLink={onOpenLink}
                    resolveImageSource={resolveImageSource}
                  />
                );
              case 'paragraph':
                return (
                  <SlidesMarkdownInlineRun
                    key={idx}
                    tokens={block.inlines}
                    variant={bodyVariant}
                    compact={compact}
                    interactive={interactive}
                    onOpenLink={onOpenLink}
                    resolveImageSource={resolveImageSource}
                  />
                );
              case 'code':
                return (
                  <View
                    key={idx}
                    style={[
                      styles.codeBlock,
                      {
                        backgroundColor: theme.colors.surfaceSunken,
                        borderRadius: theme.radius.sm,
                        padding: compact ? theme.space['1'] : theme.space['2'],
                      },
                    ]}
                  >
                    <Text
                      variant={compact ? 'small' : 'numeric'}
                      selectable={interactive && !compact}
                      numberOfLines={compact ? 2 : undefined}
                    >
                      {block.code}
                    </Text>
                  </View>
                );
              case 'blockquote':
                return (
                  <View
                    key={idx}
                    style={[
                      styles.blockquote,
                      {
                        borderLeftColor: theme.colors.borderStrong,
                        paddingLeft: compact
                          ? theme.space['2']
                          : theme.space['3'],
                      },
                    ]}
                  >
                    <SlidesMarkdownInlineRun
                      tokens={block.inlines}
                      variant={bodyVariant}
                      tone="muted"
                      compact={compact}
                      interactive={interactive}
                      onOpenLink={onOpenLink}
                      resolveImageSource={resolveImageSource}
                    />
                  </View>
                );
              case 'list':
                return (
                  <View
                    key={idx}
                    style={{ gap: compact ? 2 : theme.space['1'] }}
                  >
                    {block.items.map((itemTokens, itemIdx) => (
                      <View
                        key={itemIdx}
                        style={[
                          styles.listItem,
                          {
                            gap: compact ? theme.space['1'] : theme.space['2'],
                          },
                        ]}
                      >
                        <Text variant={bodyVariant} tone="muted">
                          {block.ordered ? `${block.start + itemIdx}.` : '-'}
                        </Text>
                        <View style={styles.flex}>
                          <SlidesMarkdownInlineRun
                            tokens={itemTokens}
                            variant={bodyVariant}
                            compact={compact}
                            interactive={interactive}
                            onOpenLink={onOpenLink}
                            resolveImageSource={resolveImageSource}
                          />
                        </View>
                      </View>
                    ))}
                  </View>
                );
              case 'table':
                return (
                  <View
                    key={idx}
                    style={[styles.table, { borderColor: theme.colors.border }]}
                  >
                    <View
                      style={[
                        styles.tableRow,
                        {
                          backgroundColor: theme.colors.surfaceSunken,
                          borderBottomColor: theme.colors.border,
                        },
                      ]}
                    >
                      {block.headers.map((cell, cellIdx) => (
                        <View
                          key={cellIdx}
                          style={[
                            styles.tableCell,
                            { padding: compact ? 2 : theme.space['1.5'] },
                          ]}
                        >
                          <SlidesMarkdownInlineRun
                            tokens={cell}
                            variant={compact ? 'small' : 'ui-sm'}
                            compact={compact}
                            interactive={interactive}
                            onOpenLink={onOpenLink}
                            resolveImageSource={resolveImageSource}
                          />
                        </View>
                      ))}
                    </View>
                    {block.rows.map((row, rowIdx) => (
                      <View
                        key={rowIdx}
                        style={[
                          styles.tableRow,
                          { borderBottomColor: theme.colors.border },
                        ]}
                      >
                        {row.map((cell, cellIdx) => (
                          <View
                            key={cellIdx}
                            style={[
                              styles.tableCell,
                              { padding: compact ? 2 : theme.space['1.5'] },
                            ]}
                          >
                            <SlidesMarkdownInlineRun
                              tokens={cell}
                              variant={bodyVariant}
                              compact={compact}
                              interactive={interactive}
                              onOpenLink={onOpenLink}
                              resolveImageSource={resolveImageSource}
                            />
                          </View>
                        ))}
                      </View>
                    ))}
                  </View>
                );
              case 'divider':
                return (
                  <View
                    key={idx}
                    style={[
                      styles.divider,
                      { backgroundColor: theme.colors.border },
                    ]}
                  />
                );
            }
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    aspectRatio: 16 / 9,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  codeBlock: {
    width: '100%',
  },
  blockquote: {
    borderLeftWidth: 3,
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  flex: {
    flex: 1,
  },
  table: {
    borderWidth: 1,
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tableCell: {
    flex: 1,
  },
  divider: {
    height: 1,
    width: '100%',
  },
});
