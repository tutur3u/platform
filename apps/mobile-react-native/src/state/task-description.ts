import type { TipTapNode } from '../features/documents/editTypes';
import { isRecord } from '../logic/shared/json';
import { storedDocument } from './task-draft';

const partsOf = (node: TipTapNode): readonly TipTapNode[] =>
  Array.isArray(node.content) ? (node.content.filter(isRecord) as never) : [];

const isInline = ({ type }: TipTapNode) =>
  type === 'text' || type === 'hardBreak' || type === 'mention';

/** What stands for a part that has no words of its own. */
export interface MediaNames {
  readonly image: string;
  readonly video: string;
}

const mediaName = ({ type }: TipTapNode, names: MediaNames) =>
  type === 'image' || type === 'imageResize'
    ? names.image
    : type === 'video' || type === 'youtube'
      ? names.video
      : null;

function words(part: TipTapNode): string {
  if (part.type === 'hardBreak') return '\n';
  if (part.type === 'mention') {
    const { label, displayName } = part.attrs ?? {};
    return `@${String(label ?? displayName ?? '')}`;
  }
  return typeof part.text === 'string' ? part.text : '';
}

function lines(node: TipTapNode, names: MediaNames, depth = 0): string[] {
  const media = mediaName(node, names);
  if (media !== null) return [media];
  const parts = partsOf(node);
  const indent = '  '.repeat(depth);
  switch (node.type) {
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return parts.flatMap((item, index) => {
        const mark =
          node.type === 'orderedList'
            ? `${index + 1}. `
            : node.type === 'taskList'
              ? item.attrs?.checked === true
                ? '[x] '
                : '[ ] '
              : '• ';
        const [first = '', ...rest] = partsOf(item).flatMap((part) =>
          lines(part, names, String(part.type).endsWith('List') ? depth + 1 : 0)
        );
        return [indent + mark + first, ...rest];
      });
    case 'tableRow':
      return [parts.map((cell) => lines(cell, names).join(' ')).join(' | ')];
  }
  if (parts.length > 0 && !parts.some(isInline)) {
    return parts.flatMap((part) => lines(part, names, depth));
  }
  let text = '';
  let afterMedia = false;
  for (const part of parts) {
    const media = mediaName(part, names);
    const piece = media ?? words(part);
    // A name in the middle of a sentence is a word of its own.
    const touches =
      (media !== null || afterMedia) &&
      /\S$/.test(text) &&
      /^[^\s.,;:!?)]/.test(piece);
    text += touches ? ` ${piece}` : piece;
    afterMedia = media !== null;
  }
  return [text];
}

/** The words of a stored description, without its formatting. */
export function readableDescription(
  stored: string | null,
  names: MediaNames
): string {
  const document = storedDocument(stored);
  return document
    ? lines(document, names).join('\n').trim()
    : (stored?.trim() ?? '');
}
