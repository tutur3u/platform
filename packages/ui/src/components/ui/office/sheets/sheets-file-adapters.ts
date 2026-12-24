import {
  type CsvFieldParser,
  csvParserFromPapa,
  SheetFileError,
} from '@tuturuuu/office-sheets-core/file-csv';
import type {
  XlsxByteWriter,
  XlsxWriteModel,
} from '@tuturuuu/office-sheets-core/file-xlsx';
import { formatAddress } from '@tuturuuu/office-sheets-core/grid';
import type { XLSX } from '@tuturuuu/ui/xlsx';

/**
 * Reads at most `maxBytes` from a user-chosen file. The declared size is
 * checked before any read, and the read is sliced one byte past the limit so
 * a size that under-reports still cannot load more than that.
 */
export async function readBoundedFile(
  file: Blob,
  maxBytes: number
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new SheetFileError('input-bytes', 'file byte limit is invalid');
  }
  if (file.size > maxBytes) {
    throw new SheetFileError('input-bytes', 'file exceeds the byte limit');
  }
  const bytes = new Uint8Array(await file.slice(0, maxBytes + 1).arrayBuffer());
  if (bytes.byteLength > maxBytes) {
    throw new SheetFileError('input-bytes', 'file exceeds the byte limit');
  }
  return bytes;
}

/**
 * Loads PapaParse on demand, when the user starts an import. The core passes
 * its fixed config (comma delimiter, no header, no dynamic typing), so every
 * field stays a string. Expected version: `PAPA_PARSE.version`.
 */
export async function loadCsvParser(): Promise<CsvFieldParser> {
  const { default: Papa } = await import('papaparse');
  return csvParserFromPapa({
    parse: (input, config) => Papa.parse<string[]>(input, { ...config }),
  });
}

/** SheetJS cell shapes this writer emits. */
export type SheetJsCell =
  | { readonly t: 's'; readonly v: string }
  /** `z` is the number format. */
  | { readonly t: 'n'; readonly v: number; readonly z?: string }
  | { readonly t: 'b'; readonly v: boolean }
  /** Formula with no cached value; `f` has no leading `=`. */
  | { readonly t: 'z'; readonly f: string };

export interface SheetJsWorkbook {
  readonly SheetNames: string[];
  readonly Sheets: Record<string, Record<string, SheetJsCell | string>>;
}

/** The part of SheetJS the writer needs. */
export type SheetJsWriteApi = Pick<typeof XLSX, 'write'>;
type SheetJsBook = Parameters<SheetJsWriteApi['write']>[0];

/**
 * Builds SheetJS cell objects directly instead of through `aoa_to_sheet` or
 * `json_to_sheet`, so no string is parsed: a `string` value is written as
 * text even when it starts with `=`, and only a `formula` value gets `<f>`.
 */
export function toSheetJsWorkbook(model: XlsxWriteModel): SheetJsWorkbook {
  const workbook: SheetJsWorkbook = { SheetNames: [], Sheets: {} };
  for (const sheet of model.sheets) {
    const worksheet: Record<string, SheetJsCell | string> = {};
    let maxColumn = 0;
    let maxRow = 0;
    for (const cell of sheet.cells) {
      worksheet[formatAddress(cell)] = sheetJsCell(cell.value);
      if (cell.column > maxColumn) maxColumn = cell.column;
      if (cell.row > maxRow) maxRow = cell.row;
    }
    const end = formatAddress({ column: maxColumn, row: maxRow });
    worksheet['!ref'] = `A1:${end}`;
    workbook.SheetNames.push(sheet.name);
    workbook.Sheets[sheet.name] = worksheet;
  }
  return workbook;
}

function sheetJsCell(
  value: XlsxWriteModel['sheets'][number]['cells'][number]['value']
): SheetJsCell {
  switch (value.kind) {
    case 'string':
      return { t: 's', v: value.text };
    case 'number':
      return value.decimals === undefined
        ? { t: 'n', v: value.value }
        : { t: 'n', v: value.value, z: `0.${'0'.repeat(value.decimals)}` };
    case 'boolean':
      return { t: 'b', v: value.value };
    case 'formula':
      return { t: 'z', f: value.formula.slice(1) };
    default:
      throw new SheetFileError('value', 'unknown cell kind');
  }
}

export function createSheetJsWriter(xlsx: SheetJsWriteApi): XlsxByteWriter {
  return {
    write(model) {
      // The cell objects above are a subset of SheetJS `WorkBook` cells.
      const book = toSheetJsWorkbook(model) as SheetJsBook;
      const output: unknown = xlsx.write(book, {
        type: 'array',
        bookType: 'xlsx',
        compression: true,
        bookSST: true,
      });
      // Tag checks instead of instanceof: test DOMs can swap the globals.
      if (Object.prototype.toString.call(output) === '[object ArrayBuffer]') {
        return new Uint8Array(output as ArrayBuffer);
      }
      if (ArrayBuffer.isView(output)) {
        const { buffer, byteOffset, byteLength } = output;
        return new Uint8Array(buffer, byteOffset, byteLength);
      }
      throw new SheetFileError('value', 'XLSX writer must return bytes');
    },
  };
}

/** Loads the vendored SheetJS writer on demand, when the user exports. */
export async function loadXlsxWriter(): Promise<XlsxByteWriter> {
  const { XLSX: sheetJs } = await import('@tuturuuu/ui/xlsx');
  return createSheetJsWriter(sheetJs);
}

/** Starts a browser download of `bytes`; the object URL is revoked after. */
export function downloadBytes(
  bytes: Uint8Array | string,
  fileName: string,
  type: string
): void {
  const part = typeof bytes === 'string' ? bytes : new Uint8Array(bytes);
  const url = URL.createObjectURL(new Blob([part], { type }));
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
