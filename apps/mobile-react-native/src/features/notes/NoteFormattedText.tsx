import React, { Fragment } from 'react';
import { Platform, type TextStyle } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { parseHttpUrl } from '../../logic/shared/url';
import {
  type SorbetHueName,
  Text,
  type TextProps,
  type Theme,
  useTheme,
} from '../../ui';
import { isPlainObject } from '../documents/documentEditability';
import type { TipTapNode } from '../documents/editTypes';

export const MONO_FONT = Platform.select({
  ios: 'Menlo',
  default: 'monospace',
});

export const childrenOf = (node: TipTapNode): readonly TipTapNode[] =>
  Array.isArray(node.content)
    ? node.content.filter(
        (child): child is TipTapNode =>
          isPlainObject(child) && typeof child.type === 'string'
      )
    : [];

export const attrOf = (node: TipTapNode, name: string): unknown =>
  isPlainObject(node.attrs) ? node.attrs[name] : undefined;

/** The words of a node, for a screen reader or where nothing else fits. */
export function plainText(node: TipTapNode): string {
  if (node.type === 'text')
    return typeof node.text === 'string' ? node.text : '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'mention') return mentionText(node);
  // An open list instead of recursion: a note can be nested as deep as it likes.
  const parts: string[] = [];
  const open = [...childrenOf(node)].reverse();
  for (let next = open.pop(); next; next = open.pop()) {
    const children = childrenOf(next);
    if (children.length > 0) {
      parts.push(' ');
      open.push(...[...children].reverse());
    } else parts.push(plainText({ ...next, content: undefined }));
  }
  return parts.join('').replace(/ {2,}/g, ' ').trim();
}

function mentionText(node: TipTapNode): string {
  const name = attrOf(node, 'displayName');
  if (typeof name !== 'string' || !name) return '';
  return `${attrOf(node, 'entityType') === 'task' ? '#' : '@'}${name}`;
}

export interface NoteFormattedTextProps extends TextProps {
  readonly nodes: readonly TipTapNode[];
  readonly locale: Locale;
  /** For links to a page on the web; any other link is only text. */
  readonly onOpenLink: (url: string) => void;
}

/** One run of text with its bold, links, mentions and so on. */
export function NoteFormattedText({
  nodes,
  locale,
  onOpenLink,
  ...text
}: NoteFormattedTextProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  return (
    <Text selectable {...text}>
      {nodes.map((node, index) => {
        if (node.type === 'text') {
          const url = linkOf(node);
          return (
            <Text
              // The note is shown as it is stored, so nothing moves around.
              // oxlint-disable-next-line react/no-array-index-key
              key={index}
              {...text}
              style={[text.style, markStyle(node, theme)]}
              {...(url !== null && {
                accessibilityRole: 'link',
                onPress: () => onOpenLink(url),
              })}
            >
              {plainText(node)}
            </Text>
          );
        }
        const words =
          node.type === 'hardBreak' || node.type === 'mention'
            ? plainText(node)
            : plainText(node) || `[${m.noteNotShown}]`;
        return (
          // oxlint-disable-next-line react/no-array-index-key
          <Fragment key={index}>{words}</Fragment>
        );
      })}
    </Text>
  );
}

const marksOf = (node: TipTapNode): readonly TipTapNode[] =>
  Array.isArray(node.marks)
    ? node.marks.filter(
        (mark): mark is TipTapNode =>
          isPlainObject(mark) && typeof mark.type === 'string'
      )
    : [];

function linkOf(node: TipTapNode): string | null {
  const link = marksOf(node).find(({ type }) => type === 'link');
  const href = link && attrOf(link, 'href');
  return typeof href === 'string' ? (parseHttpUrl(href)?.href ?? null) : null;
}

function markStyle(node: TipTapNode, theme: Theme): TextStyle {
  const style: TextStyle = {};
  const lines = new Set<'underline' | 'line-through'>();
  for (const mark of marksOf(node)) {
    switch (mark.type) {
      case 'bold':
        style.fontWeight = '700';
        break;
      case 'italic':
        style.fontStyle = 'italic';
        break;
      case 'underline':
        lines.add('underline');
        break;
      case 'strike':
        lines.add('line-through');
        break;
      case 'code':
        style.fontFamily = MONO_FONT;
        style.backgroundColor = theme.colors.surfaceSunken;
        break;
      case 'subscript':
      case 'superscript':
        style.fontSize = Math.round(theme.typography.body.fontSize * 0.75);
        break;
      case 'highlight': {
        const hue = hueOf(attrOf(mark, 'color'), theme) ?? 'yellow';
        style.backgroundColor = theme.hues[hue].calm;
        style.color = theme.hues[hue].ink;
        break;
      }
      case 'textStyle': {
        const hue = hueOf(attrOf(mark, 'color'), theme);
        if (hue) style.color = theme.hues[hue].ink;
        break;
      }
      case 'link':
        style.color = theme.colors.primary;
        lines.add('underline');
        break;
    }
  }
  if (lines.size > 0) {
    style.textDecorationLine =
      lines.size === 2 ? 'underline line-through' : [...lines][0];
  }
  return style;
}

/** `var(--blue)` and `var(--calendar-bg-blue)`; a fixed color could be unreadable here. */
function hueOf(value: unknown, theme: Theme): SorbetHueName | null {
  if (typeof value !== 'string') return null;
  const name = /^var\(\s*--(?:calendar-bg-)?([a-z]+)\s*\)$/i
    .exec(value.trim())?.[1]
    ?.toLowerCase();
  return name && name in theme.hues ? (name as SorbetHueName) : null;
}
