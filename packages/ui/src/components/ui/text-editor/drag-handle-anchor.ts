import type { NestedOptions } from '@tiptap/extension-drag-handle';

const TABLE_CELL_TYPES = new Set(['tableCell', 'tableHeader']);
/**
 * A toggle's title and body container only exist inside it, so neither moves
 * alone: pointing at either drags the whole toggle.
 */
const TOGGLE_PART_TYPES = new Set(['detailsSummary', 'detailsContent']);

/**
 * Which block the grip follows: any block or list item, at any depth, except
 * content inside a table cell, where the whole table is the draggable block,
 * and a toggle's title, which drags the whole toggle. Blocks inside a
 * toggle's body keep their own grips.
 * Edge detection stays off: it hands the grip to the parent whenever the
 * pointer is near a block's left or top edge, which is exactly where the
 * first line of a list item starts.
 */
export const BLOCK_DRAG_NESTING: NestedOptions = {
  edgeDetection: 'none',
  rules: [
    {
      id: 'tableCellContent',
      evaluate: ({ $pos, depth }) => {
        for (let d = 1; d < depth; d += 1) {
          if (TABLE_CELL_TYPES.has($pos.node(d).type.name)) return 1000;
        }
        return 0;
      },
    },
    {
      id: 'togglePart',
      evaluate: ({ node }) =>
        TOGGLE_PART_TYPES.has(node.type.name) ? 1000 : 0,
    },
  ],
};

/** A vertical span in viewport coordinates. */
export interface LineBox {
  top: number;
  height: number;
}

interface BlockBox {
  left: number;
  top: number;
  height: number;
}

/** Gap between the handle and the block, or the list marker before it. */
export const HANDLE_GAP = 4;

/** Blocks without a first line of text; the handle sits by their top edge. */
const BOX_BLOCK_SELECTOR =
  'table, .tableWrapper, hr, img, video, iframe, figure, [data-youtube-video]';

/** The tallest line a box block's handle is centred on. */
const BOX_BLOCK_LINE = 32;

/**
 * The zero-width rectangle the handle is placed to the left of, centred on
 * the block's first line. `markerGutter` is the room a list marker takes left
 * of the block, which the handle must clear.
 */
export function handleAnchorRect(
  block: BlockBox,
  firstLine: LineBox | null,
  markerGutter: number
): DOMRect {
  const line = firstLine ?? {
    top: block.top,
    height: Math.min(block.height, BOX_BLOCK_LINE),
  };
  return new DOMRect(
    block.left - markerGutter - HANDLE_GAP,
    line.top,
    0,
    line.height
  );
}

function px(value: string) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function firstTextNode(element: HTMLElement): Text | null {
  const walker = element.ownerDocument.createTreeWalker(
    element,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode: (node) => {
        if (!node.textContent?.trim()) return NodeFilter.FILTER_REJECT;
        // Skip controls inside the block, such as a task checkbox.
        const control = node.parentElement?.closest(
          '[contenteditable="false"]'
        );
        return control && element.contains(control)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT;
      },
    }
  );
  return walker.nextNode() as Text | null;
}

/**
 * The first line of a block as rendered: the box of its first character, or
 * for an empty block its first line box. Null for blocks such as tables and
 * images, which have no first line.
 */
export function measureFirstLine(element: HTMLElement): LineBox | null {
  if (element.matches(BOX_BLOCK_SELECTOR)) return null;

  const text = firstTextNode(element);
  if (text) {
    const range = element.ownerDocument.createRange();
    const offset = text.textContent?.search(/\S/) ?? 0;
    range.setStart(text, Math.max(0, offset));
    range.setEnd(text, Math.max(0, offset) + 1);
    const rect = range.getBoundingClientRect();
    if (rect.height > 0) return { top: rect.top, height: rect.height };
  }

  const style = getComputedStyle(element);
  const box = element.getBoundingClientRect();
  const lineHeight =
    px(style.lineHeight) || px(style.fontSize) * 1.5 || box.height;
  return {
    top: box.top + px(style.paddingTop) + px(style.borderTopWidth),
    height: lineHeight,
  };
}

/** The room left of a list item that its bullet or number occupies. */
export function markerGutter(element: HTMLElement): number {
  if (element.tagName !== 'LI') return 0;
  const style = getComputedStyle(element);
  if (style.display !== 'list-item' || style.listStylePosition === 'inside') {
    return 0;
  }
  const list = element.parentElement;
  if (!list) return 0;
  const listStyle = getComputedStyle(list);
  return px(listStyle.marginLeft) + px(listStyle.paddingLeft);
}

/** Where to put the handle for a block element. */
export function anchorForBlock(element: HTMLElement): DOMRect {
  const box = element.getBoundingClientRect();
  return handleAnchorRect(
    { left: box.left, top: box.top, height: box.height },
    measureFirstLine(element),
    markerGutter(element)
  );
}
