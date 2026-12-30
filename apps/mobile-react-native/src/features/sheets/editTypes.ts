export const SHEET_CONTENT_SCHEMA = 'sheet' as const;
export const SHEET_CONTENT_SCHEMA_VERSION = 1 as const;

/** Hard limits of sheet content v1, shared with the server and Flutter editor. */
export const SHEET_LIMITS = {
  maxSheets: 32,
  maxColumns: 256,
  maxRows: 100_000,
  maxCells: 200_000,
  maxCellChars: 32_767,
  maxText: 200,
  defaultColumns: 26,
  defaultRows: 1_000,
} as const;

/** Zero-based cell coordinate. */
export interface SheetCellCoord {
  readonly column: number;
  readonly row: number;
}

export interface SheetParsedAddress {
  readonly cell: SheetCellCoord;
  readonly columnAbsolute: boolean;
  readonly rowAbsolute: boolean;
}

export type SheetDisplayKind =
  | 'empty'
  | 'text'
  | 'number'
  | 'error'
  | 'unsupported';

export interface SheetCellDisplay {
  readonly kind: SheetDisplayKind;
  readonly text: string;
}

/** Wire JSON shape for one worksheet in sheet content v1. */
export interface SheetWorksheetV1 {
  readonly id: string;
  readonly name: string;
  readonly columnCount: number;
  readonly rowCount: number;
  readonly cells: Readonly<Record<string, string>>;
  readonly literals?: Readonly<Record<string, true>>;
  readonly [unknownKey: string]: unknown;
}

/** Wire JSON shape for sheet content v1. */
export interface SheetContentV1 {
  readonly activeSheetId: string;
  readonly sheets: readonly SheetWorksheetV1[];
  readonly [unknownKey: string]: unknown;
}

/** Parsed worksheet preserving unknown keys verbatim for lossless saves. */
export interface SheetWorksheetModel {
  readonly id: string;
  readonly name: string;
  readonly columnCount: number;
  readonly rowCount: number;
  readonly cells: Readonly<Record<string, string>>;
  readonly literals: Readonly<Record<string, true>> | null;
  readonly extra: Readonly<Record<string, unknown>>;
}

/** Parsed workbook preserving unknown keys verbatim for lossless saves. */
export interface SheetWorkbookModel {
  readonly activeSheetId: string;
  readonly sheets: readonly SheetWorksheetModel[];
  readonly extra: Readonly<Record<string, unknown>>;
}

export type SheetEditRejection =
  | {
      readonly kind: 'cell-too-long';
      readonly maxChars: number;
      readonly actualChars: number;
    }
  | {
      readonly kind: 'max-cells';
      readonly maxCells: number;
    }
  | {
      readonly kind: 'out-of-bounds';
      readonly maxColumns: number;
      readonly maxRows: number;
    }
  | {
      readonly kind: 'max-sheets';
      readonly maxSheets: number;
    };

export interface SheetCellUpdateResult {
  readonly workbook: SheetWorkbookModel;
  readonly changed: boolean;
  readonly rejection: SheetEditRejection | null;
}

export interface SheetAddWorksheetResult {
  readonly workbook: SheetWorkbookModel;
  readonly added: boolean;
  readonly rejection: SheetEditRejection | null;
}

export type SheetSaveState = 'saved' | 'dirty' | 'saving' | 'error';

export type SheetMoveDirection = 'down' | 'up' | 'right' | 'left' | 'none';

/**
 * Exact body sent to `PUT /api/v1/workspaces/:wsId/office/items/:itemId/content`.
 * Matches `saveInput` (`z.strictObject`) on the server and `OfficeRepository.saveContent`.
 */
export interface SheetSavePayload {
  readonly content: SheetContentV1;
  readonly content_schema_version: typeof SHEET_CONTENT_SCHEMA_VERSION;
  readonly base_revision: number;
  readonly checkpoint: true;
}

export type SheetSaveResult =
  | { readonly status: 'saved'; readonly revision: number }
  | { readonly status: 'conflict'; readonly currentRevision?: number }
  | { readonly status: 'error'; readonly message?: string };

export interface SheetEditorAccess {
  readonly canRead: boolean;
  readonly canEdit: boolean;
  readonly canManage: boolean;
}

export interface SheetEditorItem {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly revision: number;
  readonly contentSchema: string;
  readonly contentSchemaVersion: number;
  readonly content: unknown;
}
