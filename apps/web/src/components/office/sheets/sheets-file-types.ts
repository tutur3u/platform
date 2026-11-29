import type {
  resolveFileLimits,
  SheetFileError,
} from '@tuturuuu/office-sheets-core/file-csv';

/** Tighter file limits; the core rejects values above its hard ceilings. */
export type SheetsFileLimits = NonNullable<
  Parameters<typeof resolveFileLimits>[0]
>;

export type SheetsFileErrorCode = SheetFileError['code'];

export type SheetsFileAction = 'import-file' | 'export-csv' | 'export-xlsx';

export interface SheetsFileLabels {
  /** Trigger text for the file menu. */
  readonly menu: string;
  /** Trigger text while an import or export runs. */
  readonly working: string;
  readonly importFile: string;
  readonly exportCsv: string;
  readonly exportXlsx: string;
  /** Failure messages by file error code; `unknown` covers anything else. */
  readonly errors: Readonly<Record<SheetsFileErrorCode | 'unknown', string>>;
}

/** CSV/XLSX import and export settings for the workbook editor. */
export interface SheetsFileTransfer {
  readonly labels: SheetsFileLabels;
  /** Download name without extension; defaults to the active sheet name. */
  readonly fileName?: string;
  readonly limits?: SheetsFileLimits;
}
