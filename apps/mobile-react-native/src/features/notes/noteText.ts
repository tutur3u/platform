import { formatMessage, type Messages } from '../../l10n';
import { isPlainObject } from '../documents/documentEditability';
import type { TipTapNode } from '../documents/editTypes';

export const childrenOf = (node: TipTapNode): readonly TipTapNode[] =>
  Array.isArray(node.content)
    ? node.content.filter(
        (child): child is TipTapNode =>
          isPlainObject(child) && typeof child.type === 'string'
      )
    : [];

export const attrOf = (node: TipTapNode, name: string): unknown =>
  isPlainObject(node.attrs) ? node.attrs[name] : undefined;

const MAX_NAME_LENGTH = 255;

const nameIn = (node: TipTapNode, name: string): string => {
  const value = attrOf(node, name);
  return typeof value === 'string'
    ? value.slice(0, MAX_NAME_LENGTH).trim()
    : '';
};

function mentionText(node: TipTapNode, m: Messages): string {
  const kind = attrOf(node, 'entityType');
  // A linked note has one fixed name here.
  if (kind === 'note') return m.noteLinked;
  const name = nameIn(node, 'displayName') || m.noteUnknownName;
  return `${kind === 'task' ? '#' : '@'}${name}`;
}

/** Nothing is missing where one of these is empty. */
const EMPTY_WITHOUT_LOSS = new Set([
  'blockquote',
  'bulletList',
  'codeBlock',
  'doc',
  'heading',
  'horizontalRule',
  'listItem',
  'orderedList',
  'paragraph',
  'table',
  'tableCell',
  'tableHeader',
  'tableRow',
  'taskItem',
  'taskList',
]);

/** Says what is not shown in place of `node`; null when nothing is missing. */
export function missingText(node: TipTapNode, m: Messages): string | null {
  switch (node.type) {
    case 'image':
    case 'imageResize': {
      const alt = nameIn(node, 'alt');
      return alt ? formatMessage(m.noteImageNamed, { alt }) : m.noteImage;
    }
    case 'video':
    case 'youtube':
      return m.noteVideo;
    default:
      return EMPTY_WITHOUT_LOSS.has(node.type) || childrenOf(node).length > 0
        ? null
        : m.noteNotShown;
  }
}

const BLOCKS = new Set(['paragraph', 'heading', 'codeBlock', 'tableRow']);

/**
 * The words of a node without its formatting. `missing` also names what cannot
 * be shown. An open list instead of recursion: a note can be nested deeply.
 */
export function wordsOf(node: TipTapNode, m: Messages, missing = true): string {
  const parts: string[] = [];
  const open = [node];
  for (let next = open.pop(); next; next = open.pop()) {
    if (next.type === 'text') {
      if (typeof next.text === 'string') parts.push(next.text);
    } else if (next.type === 'hardBreak') parts.push('\n');
    else if (next.type === 'mention') parts.push(mentionText(next, m));
    else {
      const lost = missing ? missingText(next, m) : null;
      if (lost) parts.push(` [${lost}] `);
      if (BLOCKS.has(next.type)) parts.push(' ');
      const children = childrenOf(next);
      for (let at = children.length - 1; at >= 0; at -= 1) {
        const child = children[at];
        if (child) open.push(child);
      }
    }
  }
  return parts.join('');
}
