import {
  type CsvFieldParser,
  exportCsv,
  importCsv,
  resolveFileLimits,
  SheetFileError,
} from '@tuturuuu/office-sheets-core/file-csv';
import { createOoxmlEntryParser } from '@tuturuuu/office-sheets-core/file-ooxml';
import {
  type XlsxByteWriter,
  writeXlsx,
} from '@tuturuuu/office-sheets-core/file-xlsx';
import { importXlsx } from '@tuturuuu/office-sheets-core/file-xlsx-import';
import {
  loadCsvParser,
  loadXlsxWriter,
  readBoundedFile,
} from './sheets-file-adapters';
import {
  fileSheetToWorksheet,
  fileStem,
  portableSheetNames,
  worksheetsToFileWorkbook,
} from './sheets-file-model';
import type { SheetsFileLimits } from './sheets-file-types';
import type {
  SheetsWorkbook,
  SheetsWorksheet,
  SheetsWorksheetBounds,
} from './workbook-model';

export interface ImportCsvWorksheetOptions {
  readonly id: string;
  readonly name: string;
  readonly bounds?: SheetsWorksheetBounds;
  readonly limits?: SheetsFileLimits;
  /** Defaults to PapaParse, loaded on first use. */
  readonly parser?: CsvFieldParser;
}

/**
 * Reads a CSV file into a new worksheet. The file is read within the input
 * byte limit before parsing. Fields that start with `=` stay literal text.
 */
export async function importCsvWorksheet(
  file: Blob,
  options: ImportCsvWorksheetOptions
): Promise<SheetsWorksheet> {
  const limits = resolveFileLimits(options.limits);
  const bytes = await readBoundedFile(file, limits.maxInputBytes);
  const parser = options.parser ?? (await loadCsvParser());
  const book = importCsv(bytes, parser, limits);
  const parsed = book.sheets[0] ?? { name: options.name, cells: [] };
  return fileSheetToWorksheet(parsed, options.id, options.name, options.bounds);
}

export async function readXlsxWorkbook(file: Blob, limits?: SheetsFileLimits) {
  const resolved = resolveFileLimits(limits);
  const bytes = await readBoundedFile(file, resolved.maxInputBytes);
  return importXlsx(bytes, createOoxmlEntryParser(new DOMParser()), {
    limits: resolved,
  });
}

export async function parseFileWorksheets(
  file: File,
  options: {
    readonly createSheetId: () => string;
    readonly fallbackName: string;
    readonly bounds?: SheetsWorksheetBounds;
    readonly limits?: SheetsFileLimits;
  }
): Promise<readonly SheetsWorksheet[]> {
  if (/\.xlsx$/i.test(file.name)) {
    const workbook = await readXlsxWorkbook(file, options.limits);
    return workbook.sheets.map((sheet) =>
      fileSheetToWorksheet(
        sheet,
        options.createSheetId(),
        sheet.name,
        options.bounds
      )
    );
  }
  return [
    await importCsvWorksheet(file, {
      ...options,
      id: options.createSheetId(),
      name: fileStem(file.name, options.fallbackName),
    }),
  ];
}

export function nameImportedWorksheets(
  workbook: SheetsWorkbook,
  imported: readonly SheetsWorksheet[],
  fallbackName: (position: number) => string,
  limits?: SheetsFileLimits
): readonly SheetsWorksheet[] {
  const existing = workbook.sheets.map((sheet) => sheet.name);
  if (existing.length + imported.length > resolveFileLimits(limits).maxSheets) {
    throw new SheetFileError('dimensions', 'Workbook exceeds the sheet limit');
  }
  const names = portableSheetNames(
    [...existing, ...imported.map((sheet) => sheet.name)],
    fallbackName
  ).slice(existing.length);
  return imported.map((sheet, index) => ({
    ...sheet,
    name: names[index] ?? sheet.name,
  }));
}

/**
 * UTF-8 byte order mark so spreadsheet apps detect UTF-8 in a downloaded CSV.
 * `importCsv` strips it on the way back in.
 */
export const CSV_BYTE_ORDER_MARK = '﻿';

/** One worksheet as CSV text; formula-like text is guarded by the core. */
export function exportWorksheetCsv(
  sheet: SheetsWorksheet,
  fallbackName: (position: number) => string,
  limits?: SheetsFileLimits
): string {
  return exportCsv(worksheetsToFileWorkbook([sheet], fallbackName), limits);
}

/** Every worksheet as XLSX bytes, within the output byte limit. */
export async function exportWorkbookXlsx(
  workbook: SheetsWorkbook,
  fallbackName: (position: number) => string,
  limits?: SheetsFileLimits,
  writer?: XlsxByteWriter
): Promise<Uint8Array> {
  const file = worksheetsToFileWorkbook(workbook.sheets, fallbackName);
  return writeXlsx(file, writer ?? (await loadXlsxWriter()), limits);
}
