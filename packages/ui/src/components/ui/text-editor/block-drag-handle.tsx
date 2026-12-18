'use client';

import { DragHandle } from '@tiptap/extension-drag-handle-react';
import type { Editor } from '@tiptap/react';
import { GripVertical } from '@tuturuuu/icons';
import { useCallback, useRef } from 'react';
import { anchorForBlock, BLOCK_DRAG_NESTING } from './drag-handle-anchor';

const POSITION = { placement: 'left', strategy: 'absolute' } as const;

/**
 * A grip beside the hovered block, list item or quote, centred on its first
 * line. Dragging it moves the block; adjacent lists left behind are merged by
 * the list join plugin.
 */
export function BlockDragHandle({ editor }: { editor: Editor }) {
  const positionRef = useRef(-1);

  const onNodeChange = useCallback(({ pos }: { pos: number }) => {
    positionRef.current = pos;
  }, []);

  const getReferencedVirtualElement = useCallback(() => {
    const pos = positionRef.current;
    if (pos < 0 || editor.isDestroyed) return null;
    const dom = editor.view.nodeDOM(pos);
    if (!(dom instanceof HTMLElement)) return null;
    return {
      getBoundingClientRect: () => anchorForBlock(dom),
      contextElement: dom,
    };
  }, [editor]);

  return (
    <DragHandle
      editor={editor}
      nested={BLOCK_DRAG_NESTING}
      computePositionConfig={POSITION}
      onNodeChange={onNodeChange}
      getReferencedVirtualElement={getReferencedVirtualElement}
      className="z-20"
    >
      <div
        className="flex size-6 cursor-grab items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:cursor-grabbing"
        data-testid="block-drag-handle"
      >
        <GripVertical className="size-4" />
      </div>
    </DragHandle>
  );
}
