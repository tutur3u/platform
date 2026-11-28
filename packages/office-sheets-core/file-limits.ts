export type SheetFileErrorCode =
  | 'input-bytes'
  | 'output-bytes'
  | 'dimensions'
  | 'value'
  | 'csv-parse'
  | 'xlsx-archive';

export class SheetFileError extends Error {
  readonly code: SheetFileErrorCode;

  constructor(code: SheetFileErrorCode, message: string) {
    super(message);
    this.name = 'SheetFileError';
    this.code = code;
  }
}

/**
 * Hard ceilings for portable sheet files. Callers may tighten a limit and
 * cannot raise it. Rectangle area is capped separately from occupied cells so
 * one far cell cannot make export materialize a huge dense grid.
 */
export interface FileLimits {
  readonly maxInputBytes: number;
  readonly maxOutputBytes: number;
  readonly maxExpandedBytes: number;
  readonly maxSheets: number;
  readonly maxRows: number;
  readonly maxColumns: number;
  readonly maxCells: number;
  readonly maxGridCells: number;
  readonly maxCellChars: number;
  readonly maxZipEntries: number;
}

export const HARD_FILE_LIMITS: FileLimits = Object.freeze({
  maxInputBytes: 8 * 1024 * 1024,
  maxOutputBytes: 8 * 1024 * 1024,
  maxExpandedBytes: 32 * 1024 * 1024,
  maxSheets: 32,
  maxRows: 100_000,
  maxColumns: 256,
  maxCells: 200_000,
  maxGridCells: 1_000_000,
  maxCellChars: 32_767,
  maxZipEntries: 1_024,
});

export function resolveFileLimits(override?: Partial<FileLimits>): FileLimits {
  const limits: FileLimits = {
    maxInputBytes: override?.maxInputBytes ?? HARD_FILE_LIMITS.maxInputBytes,
    maxOutputBytes: override?.maxOutputBytes ?? HARD_FILE_LIMITS.maxOutputBytes,
    maxExpandedBytes:
      override?.maxExpandedBytes ?? HARD_FILE_LIMITS.maxExpandedBytes,
    maxSheets: override?.maxSheets ?? HARD_FILE_LIMITS.maxSheets,
    maxRows: override?.maxRows ?? HARD_FILE_LIMITS.maxRows,
    maxColumns: override?.maxColumns ?? HARD_FILE_LIMITS.maxColumns,
    maxCells: override?.maxCells ?? HARD_FILE_LIMITS.maxCells,
    maxGridCells: override?.maxGridCells ?? HARD_FILE_LIMITS.maxGridCells,
    maxCellChars: override?.maxCellChars ?? HARD_FILE_LIMITS.maxCellChars,
    maxZipEntries: override?.maxZipEntries ?? HARD_FILE_LIMITS.maxZipEntries,
  };
  assertLimit(
    limits.maxInputBytes,
    HARD_FILE_LIMITS.maxInputBytes,
    'maxInputBytes'
  );
  assertLimit(
    limits.maxOutputBytes,
    HARD_FILE_LIMITS.maxOutputBytes,
    'maxOutputBytes'
  );
  assertLimit(
    limits.maxExpandedBytes,
    HARD_FILE_LIMITS.maxExpandedBytes,
    'maxExpandedBytes'
  );
  assertLimit(limits.maxSheets, HARD_FILE_LIMITS.maxSheets, 'maxSheets');
  assertLimit(limits.maxRows, HARD_FILE_LIMITS.maxRows, 'maxRows');
  assertLimit(limits.maxColumns, HARD_FILE_LIMITS.maxColumns, 'maxColumns');
  assertLimit(limits.maxCells, HARD_FILE_LIMITS.maxCells, 'maxCells');
  assertLimit(
    limits.maxGridCells,
    HARD_FILE_LIMITS.maxGridCells,
    'maxGridCells'
  );
  assertLimit(
    limits.maxCellChars,
    HARD_FILE_LIMITS.maxCellChars,
    'maxCellChars'
  );
  assertLimit(
    limits.maxZipEntries,
    HARD_FILE_LIMITS.maxZipEntries,
    'maxZipEntries'
  );
  return limits;
}

function assertLimit(value: number, hard: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 1 || value > hard) {
    throw new SheetFileError(
      'dimensions',
      `${label} is outside the hard file limit`
    );
  }
}
