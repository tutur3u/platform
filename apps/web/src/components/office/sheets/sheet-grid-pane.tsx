'use client';

import type { ReactNode } from 'react';
import { type Bounds, isInBounds, type PaneSpan, paneRect } from './geometry';
import type {
  SheetAxis,
  SheetCellAddress,
  SheetCellRenderProps,
} from './types';

export const cellId = (gridId: string, cell: SheetCellAddress) =>
  `${gridId}-r${cell.row}-c${cell.column}`;

export interface SheetGridPaneProps {
  readonly gridId: string;
  readonly columns: SheetAxis;
  readonly rows: SheetAxis;
  readonly columnPane: PaneSpan;
  readonly rowPane: PaneSpan;
  readonly left: number;
  readonly top: number;
  readonly bounds: Bounds;
  readonly focus: SheetCellAddress;
  readonly getCellText: (cell: SheetCellAddress) => string;
  readonly renderCell?: (props: SheetCellRenderProps) => ReactNode;
  readonly editor?: ReactNode;
}

/** One quadrant of cells (frozen or scrolling on each axis) with its selection layer. */
export function SheetGridPane({
  gridId,
  columns,
  rows,
  columnPane,
  rowPane,
  left,
  top,
  bounds,
  focus,
  getCellText,
  renderCell,
  editor,
}: SheetGridPaneProps) {
  if (columnPane.extent <= 0 || rowPane.extent <= 0) return null;
  const selectionX = paneRect(
    columns,
    columnPane,
    bounds.firstColumn,
    bounds.lastColumn
  );
  const selectionY = paneRect(rows, rowPane, bounds.firstRow, bounds.lastRow);
  const activeX = paneRect(columns, columnPane, focus.column, focus.column);
  const activeY = paneRect(rows, rowPane, focus.row, focus.row);
  const multiple =
    bounds.firstColumn !== bounds.lastColumn ||
    bounds.firstRow !== bounds.lastRow;

  return (
    <div
      className="absolute overflow-hidden"
      style={{ left, top, width: columnPane.extent, height: rowPane.extent }}
    >
      {rowPane.tracks.map((rowTrack) => (
        <div
          key={rowTrack.index}
          role="row"
          aria-rowindex={rowTrack.index + 2}
          className="absolute inset-x-0"
          style={{ top: rowTrack.start, height: rowTrack.size }}
        >
          {columnPane.tracks.map((columnTrack) => {
            const cell = { column: columnTrack.index, row: rowTrack.index };
            const selected = isInBounds(bounds, cell);
            const active =
              cell.column === focus.column && cell.row === focus.row;
            return (
              <div
                key={columnTrack.index}
                id={cellId(gridId, cell)}
                role="gridcell"
                aria-colindex={columnTrack.index + 1}
                aria-selected={selected}
                data-column={cell.column}
                data-row={cell.row}
                className="absolute inset-y-0 truncate border-border border-r border-b bg-background px-1.5 text-foreground text-xs tabular-nums"
                style={{
                  left: columnTrack.start,
                  width: columnTrack.size,
                  lineHeight: `${rowTrack.size - 1}px`,
                }}
              >
                {renderCell
                  ? renderCell({ cell, selected, active })
                  : getCellText(cell)}
              </div>
            );
          })}
        </div>
      ))}
      {multiple && selectionX && selectionY ? (
        <div
          aria-hidden
          className="pointer-events-none absolute border border-primary bg-primary/10"
          style={{
            left: selectionX.start,
            top: selectionY.start,
            width: selectionX.size,
            height: selectionY.size,
          }}
        />
      ) : null}
      {activeX && activeY ? (
        <div
          className="pointer-events-none absolute border-2 border-primary group-focus-visible:ring-2 group-focus-visible:ring-ring/40"
          style={{
            left: activeX.start,
            top: activeY.start,
            width: activeX.size,
            height: activeY.size,
          }}
        >
          {editor ? (
            <div className="pointer-events-auto absolute inset-0">{editor}</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
