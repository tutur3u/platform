'use client';

import { cn } from '@tuturuuu/utils/format';
import { type Ref, useId, useImperativeHandle } from 'react';
import {
  axisPanes,
  defaultColumnLabel,
  MAX_SCROLL_EXTENT,
  type PaneSpan,
  scrollToReveal,
  selectionBounds,
} from './geometry';
import { SheetHeaderStrip } from './sheet-grid-headers';
import { handleSheetKeyDown } from './sheet-grid-keyboard';
import { cellId, SheetGridPane } from './sheet-grid-pane';
import { useSheetGridPointer } from './sheet-grid-pointer';
import type { SheetCellAddress, SheetGridHandle, SheetGridProps } from './types';
import { useSheetViewport } from './use-sheet-viewport';

const rendered = (pane: { frozen: PaneSpan; scrolling: PaneSpan }, index: number) =>
  [pane.frozen, pane.scrolling].some((part) => part.tracks.some((t) => t.index === index));

/**
 * Controlled, virtualized spreadsheet grid with sticky headers and frozen
 * panes. Only cells inside the viewport (plus a small overscan) are mounted.
 */
export function SheetGrid({
  ref,
  columns,
  rows,
  selection,
  onSelectionChange,
  labels,
  getCellText,
  renderCell,
  formatColumnLabel = defaultColumnLabel,
  frozenColumns = 0,
  frozenRows = 0,
  rowHeaderWidth = 48,
  columnHeaderHeight = 24,
  onEditRequest,
  onClearRequest,
  editor,
  className,
}: SheetGridProps & { readonly ref?: Ref<SheetGridHandle> }) {
  const gridId = useId();
  const { viewport, ref: viewportRef, elementRef, onScroll } = useSheetViewport();
  const cellWidth = Math.max(0, viewport.width - rowHeaderWidth);
  const cellHeight = Math.max(0, viewport.height - columnHeaderHeight);
  const columnPanes = axisPanes(columns, frozenColumns, viewport.left, cellWidth);
  const rowPanes = axisPanes(rows, frozenRows, viewport.top, cellHeight);
  const bounds = selectionBounds(selection);
  const { focus } = selection;

  const scrollToCell = (cell: SheetCellAddress) => {
    const element = elementRef.current;
    if (!element) return;
    const width = element.clientWidth - rowHeaderWidth;
    const height = element.clientHeight - columnHeaderHeight;
    element.scrollTo({
      left: scrollToReveal(columns, cell.column, frozenColumns, element.scrollLeft, width),
      top: scrollToReveal(rows, cell.row, frozenRows, element.scrollTop, height),
    });
  };
  const focusGrid = () => elementRef.current?.focus({ preventScroll: true });
  useImperativeHandle(ref, () => ({ focus: focusGrid, scrollToCell }));

  const select = (next: typeof selection) => {
    onSelectionChange(next);
    scrollToCell(next.focus);
  };
  const pointer = useSheetGridPointer({
    columns,
    rows,
    selection,
    onSelectionChange,
    onEditRequest,
    focusGrid,
  });

  const frozenWidth = columnPanes.frozen.extent;
  const frozenHeight = rowPanes.frozen.extent;
  const paneProps = { gridId, columns, rows, bounds, focus, getCellText, renderCell, editor };
  const activeId =
    rendered(columnPanes, focus.column) && rendered(rowPanes, focus.row)
      ? cellId(gridId, focus)
      : undefined;

  return (
    <div
      ref={viewportRef}
      role="grid"
      tabIndex={0}
      aria-label={labels.grid}
      aria-rowcount={rows.maxIndex + 2}
      aria-colcount={columns.maxIndex + 1}
      aria-multiselectable
      aria-activedescendant={activeId}
      className={cn(
        'group relative min-h-0 select-none overflow-auto overscroll-contain bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
        className
      )}
      onScroll={onScroll}
      onKeyDown={(event) =>
        handleSheetKeyDown(event, {
          columns,
          rows,
          selection,
          cellAreaHeight: cellHeight,
          select,
          onEditRequest,
          onClearRequest,
        })
      }
      {...pointer}
    >
      <div
        className="relative"
        style={{
          width: Math.min(rowHeaderWidth + columns.sheetEnd, MAX_SCROLL_EXTENT),
          height: Math.min(columnHeaderHeight + rows.sheetEnd, MAX_SCROLL_EXTENT),
        }}
      >
        <div
          className="sticky top-0 left-0 overflow-hidden"
          style={{ width: viewport.width, height: viewport.height }}
        >
          {[columnPanes.frozen, columnPanes.scrolling].flatMap((columnPane, x) =>
            [rowPanes.frozen, rowPanes.scrolling].map((rowPane, y) => (
              <SheetGridPane
                key={`${x}-${y}`}
                {...paneProps}
                columnPane={columnPane}
                rowPane={rowPane}
                left={rowHeaderWidth + (x ? frozenWidth : 0)}
                top={columnHeaderHeight + (y ? frozenHeight : 0)}
              />
            ))
          )}
          {[columnPanes.frozen, columnPanes.scrolling].map((pane, x) => (
            <SheetHeaderStrip
              key={`column-${x}`}
              axis="column"
              pane={pane}
              offset={rowHeaderWidth + (x ? frozenWidth : 0)}
              thickness={columnHeaderHeight}
              bounds={bounds}
              label={formatColumnLabel}
            />
          ))}
          {[rowPanes.frozen, rowPanes.scrolling].map((pane, y) => (
            <SheetHeaderStrip
              key={`row-${y}`}
              axis="row"
              pane={pane}
              offset={columnHeaderHeight + (y ? frozenHeight : 0)}
              thickness={rowHeaderWidth}
              bounds={bounds}
              label={(row) => String(row + 1)}
            />
          ))}
          <button
            type="button"
            tabIndex={-1}
            data-select-all
            aria-label={labels.selectAll}
            className="absolute top-0 left-0 border-border border-r border-b bg-muted hover:bg-accent"
            style={{ width: rowHeaderWidth, height: columnHeaderHeight }}
          />
          {frozenWidth > 0 ? (
            <div
              aria-hidden
              className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-border"
              style={{ left: rowHeaderWidth + frozenWidth - 1 }}
            />
          ) : null}
          {frozenHeight > 0 ? (
            <div
              aria-hidden
              className="pointer-events-none absolute right-0 left-0 h-0.5 bg-border"
              style={{ top: columnHeaderHeight + frozenHeight - 1 }}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
