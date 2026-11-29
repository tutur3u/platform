import type {
  OfficeContent,
  OfficeSaveResult,
} from '@tuturuuu/internal-api/office';
import { HARD_FILE_LIMITS } from '@tuturuuu/office-sheets-core/file-csv';
import { formatAddress, parseAddress } from '@tuturuuu/office-sheets-core/grid';
import { parseSlidesContent as parseSlidesV1 } from '@tuturuuu/office-slides-core/content';
import type { SheetsWorkbook, SheetsWorksheet } from '../sheets/workbook-model';

export { createWorksheet } from '../sheets/workbook-model';

/** Editable Office kinds served by these routes, with their gating flag. */
export const OFFICE_EDITOR_KINDS = {
  slides: { flag: 'ENABLE_SLIDES', schema: 'slides', schemaVersion: 1 },
  sheet: { flag: 'ENABLE_SHEETS', schema: 'sheet', schemaVersion: 1 },
} as const;

export type OfficeEditorKind = keyof typeof OFFICE_EDITOR_KINDS;

/** Route segment for each kind (`/office/slides`, `/office/sheets`). */
export const OFFICE_KIND_SEGMENT: Record<OfficeEditorKind, string> = {
  slides: 'slides',
  sheet: 'sheets',
};

const MAX_TEXT = 200;

export class OfficeRevisionConflictError extends Error {
  constructor(readonly currentRevision: number) {
    super('Office item changed since it was loaded');
    this.name = 'OfficeRevisionConflictError';
  }
}

/**
 * Turns a save response into the acknowledged revision the saver expects.
 * A 409 carries `current_revision`; it becomes a conflict error so the saver
 * keeps its base revision and the editor keeps the unsaved draft.
 */
export function acknowledgedRevision(result: OfficeSaveResult): {
  revision: number;
} {
  if ('revision' in result) return { revision: result.revision };
  throw new OfficeRevisionConflictError(result.current_revision);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBoundedText(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT
  );
}

function isCount(value: unknown, limit: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= limit
  );
}

/** Slides content v1 is `{ markdown }`. A new item has no content yet. */
export function parseSlidesContent(content: OfficeContent): string | null {
  if (content === null) return '';
  return parseSlidesV1('slides', 1, content)?.markdown ?? null;
}

export function serializeSlidesContent(markdown: string): OfficeContent {
  return { markdown };
}

function parseWorksheet(value: unknown): SheetsWorksheet | null {
  if (!isRecord(value)) return null;
  const { id, name, columnCount, rowCount, cells, literals } = value;
  if (!isBoundedText(id) || !isBoundedText(name)) return null;
  if (!isCount(columnCount, HARD_FILE_LIMITS.maxColumns)) return null;
  if (!isCount(rowCount, HARD_FILE_LIMITS.maxRows)) return null;
  if (!isRecord(cells)) return null;

  const validKey = (key: string) => {
    const cell = parseAddress(key);
    return (
      cell !== null &&
      formatAddress(cell) === key &&
      cell.column < columnCount &&
      cell.row < rowCount
    );
  };
  for (const [key, source] of Object.entries(cells)) {
    if (
      typeof source !== 'string' ||
      source.length > HARD_FILE_LIMITS.maxCellChars ||
      !validKey(key)
    )
      return null;
  }
  if (literals !== undefined) {
    if (!isRecord(literals)) return null;
    for (const [key, flag] of Object.entries(literals)) {
      if (flag !== true || !Object.hasOwn(cells, key)) return null;
    }
  }

  return {
    id,
    name,
    columnCount,
    rowCount,
    cells: cells as Record<string, string>,
    ...(literals !== undefined && {
      literals: literals as Record<string, true>,
    }),
  };
}

/**
 * Sheet content v1 is a serialized `SheetsWorkbook`. Returns null for content
 * the editor cannot represent, so callers never save over unknown data. A new
 * item has no content and starts with one empty sheet.
 */
export function parseSheetContent(
  content: OfficeContent,
  createEmpty: () => SheetsWorkbook
): SheetsWorkbook | null {
  if (content === null) return createEmpty();
  if (!isRecord(content) || !Array.isArray(content.sheets)) return null;
  if (
    content.sheets.length === 0 ||
    content.sheets.length > HARD_FILE_LIMITS.maxSheets
  ) {
    return null;
  }
  const sheets: SheetsWorksheet[] = [];
  const ids = new Set<string>();
  let cellCount = 0;
  for (const value of content.sheets) {
    const sheet = parseWorksheet(value);
    if (!sheet || ids.has(sheet.id)) return null;
    cellCount += Object.keys(sheet.cells).length;
    if (cellCount > HARD_FILE_LIMITS.maxCells) return null;
    ids.add(sheet.id);
    sheets.push(sheet);
  }
  const { activeSheetId } = content;
  if (typeof activeSheetId !== 'string' || !ids.has(activeSheetId)) {
    return null;
  }
  return { sheets, activeSheetId };
}

export function serializeSheetContent(workbook: SheetsWorkbook): OfficeContent {
  return JSON.parse(JSON.stringify(workbook)) as OfficeContent;
}

/**
 * Whether the stored schema matches what this editor writes. An item saved
 * by a newer editor version stays unopened rather than being overwritten.
 */
export function hasEditorSchema(
  item: {
    content: OfficeContent;
    content_schema: string | null;
    content_schema_version: number;
  },
  kind: OfficeEditorKind
): boolean {
  const { schema, schemaVersion } = OFFICE_EDITOR_KINDS[kind];
  if (item.content_schema === null) return item.content === null;
  return (
    item.content_schema === schema &&
    item.content_schema_version === schemaVersion
  );
}

/** The revision saver only accepts positive safe-integer revisions. */
export function isSavableRevision(revision: number): boolean {
  return Number.isSafeInteger(revision) && revision > 0;
}
