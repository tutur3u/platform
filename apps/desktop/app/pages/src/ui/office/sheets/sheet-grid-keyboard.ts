import type { KeyboardEvent } from 'react';
import { moveFocus, pageStep } from './geometry';
import type { SheetAxis, SheetCellAddress, SheetSelection } from './types';

export interface SheetKeyboardContext {
  readonly columns: SheetAxis;
  readonly rows: SheetAxis;
  readonly selection: SheetSelection;
  readonly cellAreaHeight: number;
  readonly select: (selection: SheetSelection) => void;
  readonly onEditRequest?: (cell: SheetCellAddress) => void;
  readonly onClearRequest?: (selection: SheetSelection) => void;
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

function target(
  event: KeyboardEvent,
  focus: SheetCellAddress,
  context: SheetKeyboardContext
): SheetCellAddress | null {
  const jump = event.metaKey || event.ctrlKey;
  const arrow = ARROWS[event.key];
  if (arrow) {
    const [dc, dr] = arrow;
    if (!jump) return { column: focus.column + dc, row: focus.row + dr };
    return {
      column: dc < 0 ? 0 : dc > 0 ? context.columns.maxIndex : focus.column,
      row: dr < 0 ? 0 : dr > 0 ? context.rows.maxIndex : focus.row,
    };
  }
  const page = pageStep(context.rows, context.cellAreaHeight);
  switch (event.key) {
    case 'Home':
      return { column: 0, row: jump ? 0 : focus.row };
    case 'End':
      return jump
        ? { column: context.columns.maxIndex, row: context.rows.maxIndex }
        : { column: context.columns.maxIndex, row: focus.row };
    case 'PageUp':
      return { column: focus.column, row: focus.row - page };
    case 'PageDown':
      return { column: focus.column, row: focus.row + page };
    default:
      return null;
  }
}

/** The field of the active cell, before anything is typed into it. */
export const isWaiting = (target: EventTarget) =>
  target instanceof HTMLInputElement && target.dataset.idle !== undefined;

/**
 * Spreadsheet keys on the focused grid. Tab is left to the browser so focus
 * can always leave the grid, and letters to the field over the active cell.
 */
export function handleSheetKeyDown(
  event: KeyboardEvent,
  context: SheetKeyboardContext
) {
  // An open in-cell editor owns its keys; one that waits leaves them to the grid.
  if (event.target !== event.currentTarget && !isWaiting(event.target)) return;
  if (event.nativeEvent.isComposing) return;
  const { selection, columns, rows } = context;
  const next = target(event, selection.focus, context);
  if (next) {
    event.preventDefault();
    context.select(moveFocus(selection, next, event.shiftKey, columns, rows));
    return;
  }
  const command = event.metaKey || event.ctrlKey;
  if (command && event.key.toLowerCase() === 'a') {
    event.preventDefault();
    context.select({
      anchor: { column: columns.maxIndex, row: rows.maxIndex },
      focus: { column: 0, row: 0 },
    });
    return;
  }
  if (event.key === 'Enter' && context.onEditRequest && !event.shiftKey) {
    event.preventDefault();
    context.onEditRequest(selection.focus);
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    const row = selection.focus.row + (event.shiftKey ? -1 : 1);
    context.select(
      moveFocus(
        selection,
        { column: selection.focus.column, row },
        false,
        columns,
        rows
      )
    );
    return;
  }
  if (event.key === 'F2' && context.onEditRequest) {
    event.preventDefault();
    context.onEditRequest(selection.focus);
    return;
  }
  if (
    (event.key === 'Delete' || event.key === 'Backspace') &&
    context.onClearRequest
  ) {
    event.preventDefault();
    context.onClearRequest(selection);
    return;
  }
}
