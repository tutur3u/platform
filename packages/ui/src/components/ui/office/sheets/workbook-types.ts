import type { ReactNode } from 'react';
import type { SheetsFileTransfer } from './sheets-file-types';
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

/** Result shown in a cell. `error` lets the grid style an evaluation error. */
export type SheetsCellDisplay =
  | { readonly kind: 'value'; readonly text: string }
  | { readonly kind: 'error'; readonly text: string };

/**
 * Computes what a non-empty cell shows. The workbook editor never evaluates
 * formulas itself: without an evaluator each cell shows its raw source.
 */
export type SheetsEvaluator = (
  input: SheetsEvaluationInput
) => SheetsCellDisplay;

export interface SheetsSaveContext {
  readonly signal: AbortSignal;
}

/**
 * Persists a workbook snapshot. Rejecting marks the save as failed and keeps
 * the edits dirty; the editor never reports a save the adapter did not make.
 */
export interface SheetsSaveAdapter {
  save(workbook: SheetsWorkbook, context: SheetsSaveContext): Promise<void>;
}

export type SheetsSaveState =
  | { readonly status: 'clean' }
  | { readonly status: 'dirty' }
  | { readonly status: 'saving' }
  | { readonly status: 'saved' }
  | { readonly status: 'error'; readonly error: unknown };

export interface SheetsSaveLabels {
  readonly save: string;
  readonly saving: string;
  readonly saved: string;
  readonly failed: string;
}

export interface SheetsWorkbookLabels {
  readonly grid: Omit<SheetGridLabels, 'grid'>;
  readonly formulaBar: SheetFormulaBarLabels;
  readonly tabs: SheetTabsLabels;
  readonly cellEditor: string;
  readonly save: SheetsSaveLabels;
  /** Name for a new sheet, given its one-based position. */
  readonly newSheetName: (position: number) => string;
}

export type SheetsWorkbookEditorProps = SheetsWorkbookSource & {
  readonly labels: SheetsWorkbookLabels;
  /** Computes displayed values; without it cells show their raw source. */
  readonly evaluate?: SheetsEvaluator;
  /** Enables the save control and Ctrl/Cmd+S. */
  readonly saveAdapter?: SheetsSaveAdapter;
  readonly readOnly?: boolean;
  /** Called with whether the workbook holds edits that are not saved. */
  readonly onUnsavedChange?: (unsaved: boolean) => void;
  readonly createSheetId?: () => string;
  readonly newSheetBounds?: SheetsWorksheetBounds;
  readonly defaultColumnWidth?: number;
  readonly defaultRowHeight?: number;
  /**
   * Enables the file menu: CSV/XLSX export always, import only when the
   * editor is not read-only.
   */
  readonly fileTransfer?: SheetsFileTransfer;
  /** Extra toolbar content, placed before the save control. */
  readonly toolbar?: ReactNode;
  readonly className?: string;
};
