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
import { attrOf, wordsOf } from './noteText';

export const MONO_FONT = Platform.select({
  ios: 'Menlo',
  default: 'monospace',
});

/** Longer than any address a browser takes. */
const MAX_LINK_LENGTH = 2048;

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
              style={[text.style, markStyle(node, theme, url !== null)]}
              {...(url !== null && {
                accessibilityRole: 'link',
                onPress: () => onOpenLink(url),
              })}
            >
              {wordsOf(node, m)}
            </Text>
          );
        }
        return (
          // oxlint-disable-next-line react/no-array-index-key
          <Fragment key={index}>{wordsOf(node, m)}</Fragment>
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
  return typeof href === 'string' && href.length <= MAX_LINK_LENGTH
    ? (parseHttpUrl(href)?.href ?? null)
    : null;
}

function markStyle(node: TipTapNode, theme: Theme, opens: boolean): TextStyle {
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
        if (!opens) break;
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
