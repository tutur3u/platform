import type {
  SheetFormulaBarLabels,
  SheetGridLabels,
  SheetTabsLabels,
} from './types';
import type { SheetsWorkbook, SheetsWorksheet } from './workbook-model';

export interface SheetsEvaluationInput {
  readonly workbook: SheetsWorkbook;
  readonly sheet: SheetsWorksheet;
  readonly cell: { readonly column: number; readonly row: number };
  /** Raw stored source, never empty. */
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
