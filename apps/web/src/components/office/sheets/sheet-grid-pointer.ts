'use client';

import { type MouseEvent, type PointerEvent, useRef } from 'react';
import type { SheetAxis, SheetCellAddress, SheetSelection } from './types';

interface PointerOptions {
  readonly columns: SheetAxis;
  readonly rows: SheetAxis;
  readonly selection: SheetSelection;
  readonly onSelectionChange: (selection: SheetSelection) => void;
  readonly onEditRequest?: (
    cell: SheetCellAddress,
    initialText?: string
  ) => void;
  readonly focusGrid: () => void;
}

type Hit =
  | { readonly kind: 'cell'; readonly cell: SheetCellAddress }
  | { readonly kind: 'column'; readonly index: number }
  | { readonly kind: 'row'; readonly index: number }
  | { readonly kind: 'all' };

const SELECTOR =
  '[data-row],[data-header-column],[data-header-row],[data-select-all]';

function hitTest(target: EventTarget | null): Hit | null {
  if (!(target instanceof Element)) return null;
  const element = target.closest<HTMLElement>(SELECTOR);
  if (!element) return null;
  const { row, column, headerColumn, headerRow, selectAll } = element.dataset;
  if (row !== undefined && column !== undefined) {
    return { kind: 'cell', cell: { column: Number(column), row: Number(row) } };
  }
  if (headerColumn !== undefined)
    return { kind: 'column', index: Number(headerColumn) };
  if (headerRow !== undefined) return { kind: 'row', index: Number(headerRow) };
  return selectAll !== undefined ? { kind: 'all' } : null;
}

/**
 * Event-delegated pointer selection: press selects, Shift extends, dragging
 * over cells extends, headers select whole columns or rows. Whole-axis
 * selections keep the active cell at the top or left edge.
 */
export function useSheetGridPointer(options: PointerOptions) {
  const dragging = useRef(false);
  const { columns, rows, selection, onSelectionChange, focusGrid } = options;
  const lastRow = rows.maxIndex;
  const lastColumn = columns.maxIndex;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const hit = hitTest(event.target);
    if (!hit) return;
    event.preventDefault();
    focusGrid();
    const extend = event.shiftKey;
    const anchor = selection.anchor;
    if (hit.kind === 'cell') {
      onSelectionChange({
        anchor: extend ? anchor : hit.cell,
        focus: hit.cell,
      });
      dragging.current = event.pointerType === 'mouse';
      if (dragging.current) {
        const stop = () => {
          dragging.current = false;
        };
        window.addEventListener('pointerup', stop, { once: true });
        window.addEventListener('pointercancel', stop, { once: true });
      }
    } else if (hit.kind === 'column') {
      onSelectionChange({
        anchor: { column: extend ? anchor.column : hit.index, row: lastRow },
        focus: { column: hit.index, row: 0 },
      });
    } else if (hit.kind === 'row') {
      onSelectionChange({
        anchor: { column: lastColumn, row: extend ? anchor.row : hit.index },
        focus: { column: 0, row: hit.index },
      });
    } else {
      onSelectionChange({
        anchor: { column: lastColumn, row: lastRow },
        focus: { column: 0, row: 0 },
      });
    }
  };

  const onPointerOver = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const hit = hitTest(event.target);
    if (hit?.kind !== 'cell') return;
    const { focus } = selection;
    if (focus.column === hit.cell.column && focus.row === hit.cell.row) return;
    onSelectionChange({ anchor: selection.anchor, focus: hit.cell });
  };

  const onDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    const hit = hitTest(event.target);
    if (hit?.kind === 'cell') options.onEditRequest?.(hit.cell);
  };

  return { onPointerDown, onPointerOver, onDoubleClick };
}
