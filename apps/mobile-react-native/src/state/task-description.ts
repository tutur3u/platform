import type { TipTapNode } from '../features/documents/editTypes';
import { isRecord } from '../logic/shared/json';
import { asPersonName } from '../logic/shared/personName';
import { storedDocument } from './task-draft';

const partsOf = (node: TipTapNode): readonly TipTapNode[] =>
  Array.isArray(node.content) ? (node.content.filter(isRecord) as never) : [];

const isInline = ({ type }: TipTapNode) =>
  type === 'text' || type === 'hardBreak' || type === 'mention';

/** What stands for a part that has no words to show. */
export interface StandIns {
  readonly image: string;
  readonly video: string;
  /** Somebody without a name. */
  readonly person: string;
}

const mediaName = ({ type }: TipTapNode, names: StandIns) =>
  type === 'image' || type === 'imageResize'
    ? names.image
    : type === 'video' || type === 'youtube'
      ? names.video
      : null;

function words(part: TipTapNode, names: StandIns): string {
  if (part.type === 'hardBreak') return '\n';
  if (part.type === 'mention') {
    const { label, displayName } = part.attrs ?? {};
    return `@${asPersonName(label) ?? asPersonName(displayName) ?? names.person}`;
  }
  return typeof part.text === 'string' ? part.text : '';
}

/** Far more levels than any description needs. */
const MAX_LEVELS = 100;

/** `depth` counts the lists around a node, and `level` everything around it. */
function lines(
  node: TipTapNode,
  names: StandIns,
  depth = 0,
  level = 0
): string[] {
  if (level > MAX_LEVELS) return ['…'];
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
          lines(
            part,
            names,
            String(part.type).endsWith('List') ? depth + 1 : 0,
            level + 1
          )
        );
        return [indent + mark + first, ...rest];
      });
    case 'tableRow':
      return [
        parts
          .map((cell) => lines(cell, names, 0, level + 1).join(' '))
          .join(' | '),
      ];
  }
  if (parts.length > 0 && !parts.some(isInline)) {
    return parts.flatMap((part) => lines(part, names, depth, level + 1));
  }
  let text = '';
  let afterMedia = false;
  for (const part of parts) {
    const media = mediaName(part, names);
    const piece = media ?? words(part, names);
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
  names: StandIns
): string {
  const document = storedDocument(stored);
  return document
    ? lines(document, names).join('\n').trim()
    : (stored?.trim() ?? '');
}
