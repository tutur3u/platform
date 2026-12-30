import type { TipTapNode } from '../features/documents/editTypes';
import { isRecord } from '../logic/shared/json';
import { storedDocument } from './task-draft';

const partsOf = (node: TipTapNode): readonly TipTapNode[] =>
  Array.isArray(node.content) ? (node.content.filter(isRecord) as never) : [];

const isInline = ({ type }: TipTapNode) =>
  type === 'text' || type === 'hardBreak' || type === 'mention';

function lines(node: TipTapNode, depth = 0): string[] {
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
          lines(part, part.type.endsWith('List') ? depth + 1 : 0)
        );
        return [indent + mark + first, ...rest];
      });
    case 'tableRow':
      return [parts.map((cell) => lines(cell).join(' ')).join(' | ')];
  }
  if (parts.length > 0 && !parts.some(isInline)) {
    return parts.flatMap((part) => lines(part, depth));
  }
  const text = parts
    .map((part) => {
      if (part.type === 'hardBreak') return '\n';
      if (part.type === 'mention') {
        const { label, displayName } = part.attrs ?? {};
        return `@${String(label ?? displayName ?? '')}`;
      }
      return typeof part.text === 'string' ? part.text : '';
    })
    .join('');
  return [text];
}

/** The words of a stored description, without its formatting. */
export function readableDescription(stored: string | null): string {
  const document = storedDocument(stored);
  return document ? lines(document).join('\n').trim() : (stored?.trim() ?? '');
}
