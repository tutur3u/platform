import type { ReactNode } from 'react';

/**
 * Props adapter contract for the Sheets grid UI.
 *
 * The shapes match `packages/office-sheets-core/grid.ts` structurally, so an
 * `AxisModel` instance satisfies `SheetAxis` and a core `CellSelection` can be
 * passed straight through. The UI keeps no document state: callers own the
 * selection, values, frozen panes and active tab.
 *
 * Indexes are zero-based and ranges are inclusive. A visible span is
 * half-open, as in the core module.
 */

export interface SheetCellAddress {
  readonly column: number;
  readonly row: number;
}

export interface SheetSelection {
  readonly anchor: SheetCellAddress;
  readonly focus: SheetCellAddress;
}

export interface SheetVisibleSpan {
  readonly start: number;
  readonly end: number;
  readonly startOffset: number;
  readonly endOffset: number;
}

/** Track geometry for one axis. `AxisModel` from the core satisfies it. */
export interface SheetAxis {
  readonly maxIndex: number;
  readonly sheetEnd: number;
  size(index: number): number;
  offset(index: number): number;
  visibleSpan(scroll: number, viewport: number): SheetVisibleSpan;
}

export interface SheetGridLabels {
  /** Accessible name of the grid, such as the sheet name. */
  readonly grid: string;
  /** Accessible description of the corner control that selects the sheet. */
  readonly selectAll: string;
}

export interface SheetCellRenderProps {
  readonly cell: SheetCellAddress;
  readonly selected: boolean;
  readonly active: boolean;
}

export interface SheetGridProps {
  readonly columns: SheetAxis;
  readonly rows: SheetAxis;
  readonly selection: SheetSelection;
  readonly onSelectionChange: (selection: SheetSelection) => void;
  readonly labels: SheetGridLabels;
  /** Display text for a cell. Return an empty string for an empty cell. */
  readonly getCellText: (cell: SheetCellAddress) => string;
  /** Replaces the default text cell when a caller needs custom content. */
  readonly renderCell?: (props: SheetCellRenderProps) => ReactNode;
  /** Column header text. Defaults to A1 letters. */
  readonly formatColumnLabel?: (column: number) => string;
  readonly frozenColumns?: number;
  readonly frozenRows?: number;
  readonly rowHeaderWidth?: number;
  readonly columnHeaderHeight?: number;
  /** Enter or F2, or a printable key with its text, on the active cell. */
  readonly onEditRequest?: (
    cell: SheetCellAddress,
    initialText?: string
  ) => void;
  /** Delete or Backspace over the selection. */
  readonly onClearRequest?: (selection: SheetSelection) => void;
  /** In-cell editor drawn over the active cell while the caller is editing. */
  readonly editor?: ReactNode;
  readonly className?: string;
}

export interface SheetGridHandle {
  focus(): void;
  scrollToCell(cell: SheetCellAddress): void;
}

export interface SheetTab {
  readonly id: string;
  readonly name: string;
}

export interface SheetTabsLabels {
  readonly tabList: string;
  readonly addSheet: string;
}

export interface SheetFormulaBarLabels {
  readonly nameBox: string;
  readonly nameBoxPlaceholder: string;
  readonly invalidReference: string;
  readonly formula: string;
  readonly formulaPlaceholder: string;
}
