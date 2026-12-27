import { cn } from '@tuturuuu/utils/format';
import { type Ref, useId, useImperativeHandle, useRef } from 'react';
import {
  axisPanes,
  defaultColumnLabel,
  MAX_SCROLL_EXTENT,
  isTrackRendered,
  scrollToReveal,
  selectionBounds,
  trackPlace,
} from './geometry';
import { SheetGridCorner } from './sheet-grid-corner';
import { SheetHeaderStrip } from './sheet-grid-headers';
import { handleSheetKeyDown } from './sheet-grid-keyboard';
import { cellId, SheetGridPane } from './sheet-grid-pane';
import { useSheetGridPointer } from './sheet-grid-pointer';
import type {
  SheetCellAddress,
  SheetGridHandle,
  SheetGridProps,
} from './types';
import { useSheetViewport } from './use-sheet-viewport';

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
  const fieldRef = useRef<HTMLInputElement>(null);
  const {
    viewport,
    ref: viewportRef,
    elementRef,
    onScroll,
  } = useSheetViewport();
  const cellWidth = Math.max(0, viewport.width - rowHeaderWidth);
  const cellHeight = Math.max(0, viewport.height - columnHeaderHeight);
  const columnPanes = axisPanes(
    columns,
    frozenColumns,
    viewport.left,
    cellWidth
  );
  const rowPanes = axisPanes(rows, frozenRows, viewport.top, cellHeight);
  const bounds = selectionBounds(selection);
  const { focus } = selection;

  const scrollToCell = (cell: SheetCellAddress) => {
    const element = elementRef.current;
    if (!element) return;
    const width = element.clientWidth - rowHeaderWidth;
    const height = element.clientHeight - columnHeaderHeight;
    element.scrollTo({
      left: scrollToReveal(
        columns,
        cell.column,
        frozenColumns,
        element.scrollLeft,
        width
      ),
      top: scrollToReveal(
        rows,
        cell.row,
        frozenRows,
        element.scrollTop,
        height
      ),
    });
  };
  const focusGrid = () => {
    const field = fieldRef.current;
    // Leaving it first ends a letter that is still being composed, and keeps the draft.
    if (field && document.activeElement === field) field.blur();
    (field ?? elementRef.current)?.focus({ preventScroll: true });
  };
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
  const paneProps = {
    gridId,
    columns,
    rows,
    bounds,
    focus,
    getCellText,
    renderCell,
  };
  const activeId =
    isTrackRendered(columnPanes, focus.column) &&
    isTrackRendered(rowPanes, focus.row)
      ? cellId(gridId, focus)
      : undefined;
  const across = trackPlace(columns, columnPanes, focus.column);
  const down = trackPlace(rows, rowPanes, focus.row);

  return (
    <div
      ref={viewportRef}
      id={gridId}
      role="grid"
      tabIndex={editor ? -1 : 0}
      aria-label={labels.grid}
      aria-rowcount={rows.maxIndex + 2}
      aria-colcount={columns.maxIndex + 1}
      aria-multiselectable
      aria-activedescendant={editor ? undefined : activeId}
      className={cn(
        'group relative min-h-0 select-none overflow-auto overscroll-contain bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
        className
      )}
      onScroll={onScroll}
      onFocus={(event) => {
        if (editor && event.target === event.currentTarget) focusGrid();
      }}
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
          height: Math.min(
            columnHeaderHeight + rows.sheetEnd,
            MAX_SCROLL_EXTENT
          ),
        }}
      >
        <div
          className="sticky top-0 left-0 overflow-hidden"
          style={{ width: viewport.width, height: viewport.height }}
        >
          {[columnPanes.frozen, columnPanes.scrolling].flatMap(
            (columnPane, x) =>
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
          {editor ? (
            // One place above all panes, so the field stays the same element.
            <div
              className="pointer-events-none absolute overflow-clip"
              style={{
                left: rowHeaderWidth + across.pane.start,
                top: columnHeaderHeight + down.pane.start,
                width: across.pane.size,
                height: down.pane.size,
              }}
            >
              <div
                className="absolute border-2 border-transparent"
                style={{
                  left: across.track.start,
                  top: down.track.start,
                  width: across.track.size,
                  height: down.track.size,
                }}
              >
                {editor({ ref: fieldRef, gridId, activeId })}
              </div>
            </div>
          ) : null}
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
          <SheetGridCorner
            columnHeaderHeight={columnHeaderHeight}
            frozenHeight={frozenHeight}
            frozenWidth={frozenWidth}
            rowHeaderWidth={rowHeaderWidth}
            selectAllLabel={labels.selectAll}
          />
        </div>
      </div>
    </div>
  );
}
