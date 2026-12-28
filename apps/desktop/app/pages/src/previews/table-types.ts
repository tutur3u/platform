/** What is drawn of a table. A file that holds more says so, and stays whole. A cell of Excel holds no more letters than `cell`. */
export const TABLE_LIMITS = { rows: 50_000, columns: 200, cells: 1_500_000, cell: 32_767, letters: 24_000_000, sheets: 30 } as const;

/** How the numbers of a column or a cell are written: "$1,200.50", "12%" or "5 kg". */
export interface NumberLook { before: string; after: string; digits: number; grouped: boolean }
/** The same in the words of an Excel file, such as "#,##0.00". */
export interface ExcelLook { format: string }
/** A text as it stands there, a number with its place in `looks`, or a formula whose result is not in the file. */
export type TableCell = string | [value: number, look: number] | { formula: string };
/** What a cell holds, however it is written. */
export const cellPlain = (cell: TableCell) => typeof cell === 'string' ? cell : Array.isArray(cell) ? String(cell[0]) : cell.formula;
/** `date`: every value is a day, with or without a time, as "2026-12-23 18:30". */
export interface TableColumn { name: string; kind: 'text' | 'number' | 'date' }

export interface TableSheet {
  name: string;
  /** Excel does not show it by itself. A model reads it, so it is shown here and named. */
  hidden?: true;
  columns: TableColumn[];
  rows: TableCell[][];
  /** Where each row stands in the file, counted from 1. */
  at: number[];
  /** Lines above the row with the names, such as a title. */
  above: string[];
  looks: (NumberLook | ExcelLook)[];
  /** Rows in the file, also those that are not drawn. */
  total: number;
  /** Cells that go on in the file: the row there, as in `at`, and the column from 0. */
  cut?: [at: number, column: number][];
  /** Columns that are not drawn. */
  moreColumns: number;
}

export interface TablePreview { /** An Excel file. */ kind?: 'sheet'; sheets: TableSheet[]; /** Sheets that are not drawn. */ more: number }
