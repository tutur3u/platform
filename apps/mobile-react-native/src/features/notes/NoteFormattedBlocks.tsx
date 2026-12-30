import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { type IconName, Text, type TextProps, useTheme } from '../../ui';
import type { TipTapNode } from '../documents/editTypes';
import {
  attrOf,
  childrenOf,
  MONO_FONT,
  NoteFormattedText,
  plainText,
} from './NoteFormattedText';

/** Deeper lists and quotes are shown as their words alone. */
const DEEPEST = 12;

const INLINE = new Set(['text', 'hardBreak', 'mention', 'citation']);

export interface NoteFormattedBlockProps {
  readonly node: TipTapNode;
  readonly locale: Locale;
  readonly onOpenLink: (url: string) => void;
  readonly depth?: number;
}

/**
 * One block of a note as it is stored: a paragraph, a list, a table. What this
 * app has no form for is never left out silently.
 */
export function NoteFormattedBlock({
  node,
  locale,
  onOpenLink,
  depth = 0,
}: NoteFormattedBlockProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const children = childrenOf(node);
  const words = (text: TextProps = {}, nodes = children) => (
    <NoteFormattedText
      {...text}
      align={alignOf(node)}
      nodes={nodes}
      locale={locale}
      onOpenLink={onOpenLink}
    />
  );
  const blocks = (nodes = children) => (
    <NoteFormattedBlocks
      nodes={nodes}
      locale={locale}
      onOpenLink={onOpenLink}
      depth={depth + 1}
    />
  );
  if (depth > DEEPEST) return <Text variant="body">{plainText(node)}</Text>;

  switch (node.type) {
    case 'paragraph':
      return words();
    case 'heading': {
      const level = attrOf(node, 'level');
      return words({
        variant: level === 1 ? 'title' : level === 2 ? 'heading' : 'label',
        accessibilityRole: 'header',
      });
    }
    case 'codeBlock':
      return (
        <View
          style={[
            styles.box,
            {
              backgroundColor: theme.colors.surfaceSunken,
              borderRadius: theme.radius.md,
              padding: theme.space['3'],
            },
          ]}
        >
          {words({ variant: 'body-sm', style: styles.code })}
        </View>
      );
    case 'blockquote':
      return (
        <View
          style={{
            borderLeftWidth: 3,
            borderLeftColor: theme.colors.border,
            paddingLeft: theme.space['3'],
          }}
        >
          {blocks()}
        </View>
      );
    case 'horizontalRule':
      return (
        <View
          style={{
            height: StyleSheet.hairlineWidth,
            backgroundColor: theme.colors.border,
            marginVertical: theme.space['2'],
          }}
        />
      );
    case 'bulletList':
    case 'orderedList':
    case 'taskList': {
      const start = Number(attrOf(node, 'start') ?? 1) || 1;
      return (
        <View style={{ gap: theme.space['1'] }}>
          {children.map((item, index) => (
            // oxlint-disable-next-line react/no-array-index-key
            <View key={index} style={styles.row}>
              {item.type === 'taskItem' ? (
                <TaskMark item={item} locale={locale} />
              ) : (
                <Text variant="body" tone="muted" style={styles.mark}>
                  {node.type === 'orderedList' ? `${start + index}.` : '•'}
                </Text>
              )}
              <View style={styles.flex}>{blocks(childrenOf(item))}</View>
            </View>
          ))}
        </View>
      );
    }
    case 'table':
      return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={{ borderWidth: 1, borderColor: theme.colors.border }}>
            {children.map((line, index) => (
              // oxlint-disable-next-line react/no-array-index-key
              <View key={index} style={styles.line}>
                {childrenOf(line).map((cell, at) => (
                  <View
                    // oxlint-disable-next-line react/no-array-index-key
                    key={at}
                    style={{
                      width: 140 * (Number(attrOf(cell, 'colspan')) || 1),
                      padding: theme.space['2'],
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: theme.colors.border,
                      backgroundColor:
                        cell.type === 'tableHeader'
                          ? theme.colors.surfaceSunken
                          : undefined,
                    }}
                  >
                    {blocks(childrenOf(cell))}
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    case 'image':
    case 'imageResize': {
      const alt = attrOf(node, 'alt');
      return (
        <Missing
          icon="image-outline"
          text={typeof alt === 'string' && alt ? alt : m.noteImage}
        />
      );
    }
    case 'video':
    case 'youtube':
      return <Missing icon="videocam-outline" text={m.noteVideo} />;
    default:
      if (INLINE.has(node.type)) return words({}, [node]);
      if (children.length === 0) {
        return <Missing icon="help-circle-outline" text={m.noteNotShown} />;
      }
      return children.every(({ type }) => INLINE.has(type))
        ? words()
        : blocks();
  }
}

export function NoteFormattedBlocks({
  nodes,
  ...props
}: Omit<NoteFormattedBlockProps, 'node'> & {
  readonly nodes: readonly TipTapNode[];
}) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.space['2'] }}>
      {nodes.map((node, index) => (
        // The note is shown as it is stored, so nothing moves around.
        // oxlint-disable-next-line react/no-array-index-key
        <NoteFormattedBlock key={index} node={node} {...props} />
      ))}
    </View>
  );
}

function TaskMark({
  item,
  locale,
}: {
  readonly item: TipTapNode;
  readonly locale: Locale;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const checked = attrOf(item, 'checked');
  const state =
    checked === true
      ? 'done'
      : checked === 'indeterminate'
        ? 'started'
        : 'open';
  const icon = {
    done: 'checkbox',
    started: 'remove-circle-outline',
    open: 'square-outline',
  } as const;
  const label = {
    done: m.noteItemDone,
    started: m.noteItemStarted,
    open: m.noteItemOpen,
  };
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label[state]}
      style={styles.mark}
    >
      <Ionicons
        name={icon[state]}
        size={20}
        color={
          state === 'open' ? theme.colors.mutedForeground : theme.colors.primary
        }
      />
    </View>
  );
}

/** Stands where the note has something this app does not load. */
function Missing({
  icon,
  text,
}: {
  readonly icon: IconName;
  readonly text: string;
}) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.row,
        styles.box,
        {
          alignItems: 'center',
          borderRadius: theme.radius.md,
          backgroundColor: theme.colors.surfaceSunken,
          padding: theme.space['3'],
        },
      ]}
    >
      <Ionicons name={icon} size={20} color={theme.colors.mutedForeground} />
      <Text variant="body-sm" tone="muted" style={styles.flex}>
        {text}
      </Text>
    </View>
  );
}

function alignOf(node: TipTapNode): TextProps['align'] {
  const align = attrOf(node, 'textAlign');
  return align === 'center' || align === 'right' || align === 'justify'
    ? align
    : undefined;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', gap: 8 },
  line: { flexDirection: 'row' },
  mark: { minWidth: 20 },
  box: { alignSelf: 'stretch' },
  code: { fontFamily: MONO_FONT },
});
