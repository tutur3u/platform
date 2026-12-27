import type { ReactNode } from 'react';
import type { SheetsCellNote } from './cell-notes';
import type { SheetsWorkbookSource } from './use-sheets-workbook';
import type {
  SheetFormulaBarLabels,
  SheetGridLabels,
  SheetTabsLabels,
} from './types';
import type {
  SheetsWorkbook,
  SheetsWorksheet,
  SheetsWorksheetBounds,
} from './workbook-model';

export interface SheetsEvaluationInput {
  readonly workbook: SheetsWorkbook;
  readonly sheet: SheetsWorksheet;
  readonly cell: { readonly column: number; readonly row: number };
  /**
   * Raw stored source, never empty. Literal cells (see `isLiteralCell`) are
   * shown as stored and never reach the evaluator; an evaluator resolving a
   * reference should use `isFormulaCell` rather than a leading `=`.
   */
  readonly source: string;
}

/**
 * Result shown in a cell. `error` lets the grid style an evaluation error, and `note` marks a cell that formulas may
 * read differently from the person.
 */
export type SheetsCellDisplay =
  | {
      readonly kind: 'value';
      readonly text: string;
      readonly note?: SheetsCellNote;
    }
  | { readonly kind: 'error'; readonly text: string };

/**
 * Computes what a non-empty cell shows. The workbook editor never evaluates
 * formulas itself: without an evaluator each cell shows its raw source.
 */
export type SheetsEvaluator = (
  input: SheetsEvaluationInput
) => SheetsCellDisplay;

export interface SheetsWorkbookLabels {
  readonly grid: Omit<SheetGridLabels, 'grid'>;
  readonly formulaBar: SheetFormulaBarLabels;
  readonly tabs: SheetTabsLabels;
  readonly cellEditor: string;
  readonly undo: string;
  readonly redo: string;
  /** Name for a new sheet, given its one-based position. */
  readonly newSheetName: (position: number) => string;
}

export type SheetsWorkbookEditorProps = SheetsWorkbookSource & {
  readonly labels: SheetsWorkbookLabels;
  /** Computes displayed values; without it cells show their raw source. */
  readonly evaluate?: SheetsEvaluator;
  readonly readOnly?: boolean;
  /** The workbook with what is being typed, on every change of either. */
  readonly onDraft?: (workbook: SheetsWorkbook) => void;
  readonly createSheetId?: () => string;
  readonly newSheetBounds?: SheetsWorksheetBounds;
  readonly defaultColumnWidth?: number;
  readonly defaultRowHeight?: number;
  /** Extra toolbar content, placed at the end. */
  readonly toolbar?: ReactNode;
  readonly className?: string;
};
