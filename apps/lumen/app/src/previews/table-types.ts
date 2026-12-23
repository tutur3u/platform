/** What is drawn of a table. A file that holds more says so, and stays whole. */
export const TABLE_LIMITS = { rows: 50_000, columns: 200, cells: 1_500_000, cell: 4_000, letters: 24_000_000, sheets: 30 } as const;

/** How the numbers of a column or a cell are written: "$1,200.50", "12%" or "5 kg". */
export interface NumberLook { before: string; after: string; digits: number; grouped: boolean }
/** A text as it stands there, or a number with its place in `looks`. */
export type TableCell = string | [value: number, look: number];
/** `date`: every value is a day, with or without a time, as "2026-12-23 18:30". */
export interface TableColumn { name: string; kind: 'text' | 'number' | 'date' }

export interface TableSheet {
  name: string;
  columns: TableColumn[];
  rows: TableCell[][];
  /** Where each row stands in the file, counted from 1. */
  at: number[];
  /** Lines above the row with the names, such as a title. */
  above: string[];
  looks: NumberLook[];
  /** Rows in the file, also those that are not drawn. */
  total: number;
  /** Columns that are not drawn. */
  moreColumns: number;
}

export interface TablePreview { sheets: TableSheet[]; /** Sheets that are not drawn. */ more: number }
