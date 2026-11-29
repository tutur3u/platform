import {
  formatRange,
  parseRange,
  rectRange,
} from '@tuturuuu/office-sheets-core/grid';
import type { SheetCellAddress, SheetSelection } from './types';
import type { SheetsWorksheetBounds } from './workbook-model';

/** Name-box text for a selection: `B3` for one cell, `A1:C4` for a block. */
export function selectionReference(selection: SheetSelection): string {
  return formatRange(rectRange(selection.anchor, selection.focus));
}

/**
 * Resolves a typed reference (`B3`, `A1:C4`, `B:D`, `2:5`) against a bounded
 * sheet. Whole columns or rows span the sheet's bounds. The active cell is the
 * top-left corner. Returns null when the reference is invalid or out of bounds.
 */
export function referenceSelection(
  reference: string,
  bounds: SheetsWorksheetBounds
): SheetSelection | null {
  const range = parseRange(reference.trim());
  if (!range) return null;
  const columns = range.columns ?? { start: 0, end: bounds.columnCount - 1 };
  const rows = range.rows ?? { start: 0, end: bounds.rowCount - 1 };
  if (columns.end >= bounds.columnCount || rows.end >= bounds.rowCount) {
    return null;
  }
  return {
    anchor: { column: columns.end, row: rows.end },
    focus: { column: columns.start, row: rows.start },
  };
}

export type SheetEditMove = 'down' | 'up' | 'right' | 'left' | 'none';

const MOVES: Record<SheetEditMove, readonly [number, number]> = {
  down: [0, 1],
  up: [0, -1],
  right: [1, 0],
  left: [-1, 0],
  none: [0, 0],
};

/** Collapses the selection onto the cell next to `cell`, kept inside bounds. */
export function stepSelection(
  cell: SheetCellAddress,
  move: SheetEditMove,
  bounds: SheetsWorksheetBounds
): SheetSelection {
  const [dc, dr] = MOVES[move];
  const next = {
    column: Math.min(Math.max(cell.column + dc, 0), bounds.columnCount - 1),
    row: Math.min(Math.max(cell.row + dr, 0), bounds.rowCount - 1),
  };
  return { anchor: next, focus: next };
}
