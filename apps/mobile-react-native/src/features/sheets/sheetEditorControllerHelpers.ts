import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { ScreenStatus } from '../../ui';
import type {
  SheetCellCoord,
  SheetCellDisplay,
  SheetEditRejection,
  SheetEditorAccess,
  SheetEditorItem,
  SheetSavePayload,
  SheetSaveResult,
  SheetSaveState,
  SheetWorkbookModel,
  SheetWorksheetModel,
} from './editTypes';
import { ORIGIN_CELL, cellsEqual, clampSheetCell } from './sheetAddress';
import type { SheetFormulaEngine } from './sheetFormulaEngine';
import {
  addWorksheet,
  canAddWorksheet,
  createEmptyWorkbook,
  createEmptyWorksheet,
  getCellSource,
  getWorksheetById,
  hasSheetEditorSchema,
  parseSheetWorkbookContent,
  setActiveWorksheet,
  setWorkbookCellSource,
  validateCellEdit,
} from './sheetWorkbookModel';

export interface UseSheetEditorControllerOptions {
  scopeKey: string;
  status: ScreenStatus;
  locale: Locale;
  item: SheetEditorItem | null;
  access: SheetEditorAccess;
  saving: boolean;
  onSave?: (
    payload: SheetSavePayload
  ) => SheetSaveResult | Promise<SheetSaveResult>;
  onReload?: () => void | Promise<void>;
  onRename?: (title: string) => string | void | Promise<string | void>;
  onBack?: () => void;
  generateSheetId?: () => string;
}

export interface PendingDraft {
  readonly sheetId: string;
  readonly cell: SheetCellCoord;
  readonly text: string;
}

export function parseSheetEditorItemWorkbook(
  sourceItem: SheetEditorItem | null,
  locale: Locale,
  generateSheetId: () => string
): SheetWorkbookModel | null {
  if (!sourceItem || sourceItem.kind !== 'sheet') return null;
  if (
    !hasSheetEditorSchema({
      contentSchema: sourceItem.contentSchema,
      contentSchemaVersion: sourceItem.contentSchemaVersion,
      content: sourceItem.content,
    })
  ) {
    return null;
  }
  const m = getMessages(locale);
  const firstSheetName = formatMessage(
    m.sheetsNewSheetName,
    { position: 1 },
    locale
  );
  return parseSheetWorkbookContent(sourceItem.content, () =>
    createEmptyWorkbook(generateSheetId(), firstSheetName)
  );
}

export function preserveActiveWorksheet(
  nextWorkbook: SheetWorkbookModel | null,
  prevWorkbook: SheetWorkbookModel | null,
  preserveSelection: boolean
): SheetWorkbookModel | null {
  if (!preserveSelection || !nextWorkbook || !prevWorkbook) {
    return nextWorkbook;
  }
  const prevActiveSheetId = prevWorkbook.activeSheetId;
  if (getWorksheetById(nextWorkbook, prevActiveSheetId)) {
    return setActiveWorksheet(nextWorkbook, prevActiveSheetId);
  }
  return nextWorkbook;
}

export function resolveSheetEffectiveStatus(
  status: ScreenStatus,
  item: SheetEditorItem | null,
  access: SheetEditorAccess
): ScreenStatus {
  return status === 'no-permission' ||
    (status === 'ready' && item !== null && !access.canRead)
    ? 'no-permission'
    : status;
}

export function resolveSheetAccessFlags(params: {
  readonly effectiveStatus: ScreenStatus;
  readonly item: SheetEditorItem | null;
  readonly access: SheetEditorAccess;
  readonly workbook: SheetWorkbookModel | null;
  readonly currentRevision: number;
}): {
  readonly isUnsupported: boolean;
  readonly isReadOnly: boolean;
  readonly shouldCloseEditDialogs: boolean;
  readonly shouldCloseDiscard: boolean;
  readonly shouldCloseRename: boolean;
} {
  const isUnsupported =
    params.item !== null &&
    (params.item.kind !== 'sheet' || params.workbook === null);
  const isReadOnly =
    params.effectiveStatus !== 'ready' ||
    !params.access.canEdit ||
    isUnsupported ||
    !params.item ||
    params.currentRevision <= 0;
  return {
    isUnsupported,
    isReadOnly,
    shouldCloseEditDialogs:
      params.effectiveStatus === 'no-permission' || isReadOnly,
    shouldCloseDiscard: params.effectiveStatus === 'no-permission',
    shouldCloseRename:
      params.effectiveStatus === 'no-permission' ||
      !params.access.canEdit ||
      isUnsupported,
  };
}

export function resolveActivePendingDraft(
  pendingDraft: PendingDraft | null,
  activeSheet: SheetWorksheetModel | null
): PendingDraft | null {
  return pendingDraft && activeSheet && pendingDraft.sheetId === activeSheet.id
    ? pendingDraft
    : null;
}

export function validatePendingDraft(
  workbook: SheetWorkbookModel | null,
  activeSheet: SheetWorksheetModel | null,
  activeDraft: PendingDraft | null
): SheetEditRejection | null {
  if (!workbook || !activeSheet || !activeDraft) return null;
  return validateCellEdit(
    workbook,
    activeDraft.sheetId,
    activeDraft.cell,
    activeDraft.text
  );
}

export function clampCellForSheet(
  activeSheet: SheetWorksheetModel,
  cell: SheetCellCoord
): SheetCellCoord {
  return clampSheetCell(cell, activeSheet.columnCount, activeSheet.rowCount);
}

export function stepSelectionDown(
  activeSheet: SheetWorksheetModel,
  selection: SheetCellCoord
): SheetCellCoord {
  return clampSheetCell(
    { column: selection.column, row: selection.row + 1 },
    activeSheet.columnCount,
    activeSheet.rowCount
  );
}

export function hasPendingDraftDiff(
  pendingDraft: PendingDraft | null,
  workbook: SheetWorkbookModel | null
): boolean {
  if (!pendingDraft || !workbook) return false;
  const owner = getWorksheetById(workbook, pendingDraft.sheetId);
  return owner
    ? getCellSource(owner, pendingDraft.cell) !== pendingDraft.text
    : false;
}

export function resolveSheetSelection(
  activeSheet: SheetWorksheetModel | null,
  selections: Readonly<Record<string, SheetCellCoord>>
): SheetCellCoord {
  if (!activeSheet) return ORIGIN_CELL;
  return clampSheetCell(
    selections[activeSheet.id] ?? ORIGIN_CELL,
    activeSheet.columnCount,
    activeSheet.rowCount
  );
}

export function resolveFormulaBarText(
  activeSheet: SheetWorksheetModel | null,
  activeDraft: PendingDraft | null,
  selection: SheetCellCoord
): string {
  if (!activeSheet) return '';
  if (activeDraft && cellsEqual(activeDraft.cell, selection)) {
    return activeDraft.text;
  }
  return getCellSource(activeSheet, selection);
}

export function resolveCellDisplayValue(
  activeSheet: SheetWorksheetModel | null,
  engine: SheetFormulaEngine | null,
  activeDraft: PendingDraft | null,
  cell: SheetCellCoord
): SheetCellDisplay {
  if (!activeSheet || !engine) return { kind: 'empty', text: '' };
  if (activeDraft && cellsEqual(activeDraft.cell, cell)) {
    return {
      kind: activeDraft.text.length === 0 ? 'empty' : 'text',
      text: activeDraft.text,
    };
  }
  return engine.display(activeSheet, cell);
}

export function resolveSheetSaveState(params: {
  readonly isLocked: boolean;
  readonly isDirty: boolean;
  readonly saveFailed: boolean;
}): SheetSaveState {
  if (params.isLocked) return 'saving';
  if (!params.isDirty) return 'saved';
  return params.saveFailed ? 'error' : 'dirty';
}

export interface FlushedDraftResult {
  readonly nextWorkbook: SheetWorkbookModel | null;
  readonly nextChangeCount: number;
  readonly blocked: boolean;
  readonly clearDraft: boolean;
  readonly changed: boolean;
  readonly clearSaveError: boolean;
}

export function computeFlushedDraftResult(
  workbook: SheetWorkbookModel | null,
  pendingDraft: PendingDraft | null,
  changeCount: number,
  saveFailed: boolean,
  failedChangeCount: number
): FlushedDraftResult {
  if (!workbook || !pendingDraft) {
    return {
      nextWorkbook: workbook,
      nextChangeCount: changeCount,
      blocked: false,
      clearDraft: false,
      changed: false,
      clearSaveError: false,
    };
  }
  const result = setWorkbookCellSource(
    workbook,
    pendingDraft.sheetId,
    pendingDraft.cell,
    pendingDraft.text
  );
  if (result.rejection) {
    return {
      nextWorkbook: workbook,
      nextChangeCount: changeCount,
      blocked: true,
      clearDraft: false,
      changed: false,
      clearSaveError: false,
    };
  }
  if (result.changed) {
    const nextCount = changeCount + 1;
    return {
      nextWorkbook: result.workbook,
      nextChangeCount: nextCount,
      blocked: false,
      clearDraft: true,
      changed: true,
      clearSaveError: saveFailed && nextCount !== failedChangeCount,
    };
  }
  return {
    nextWorkbook: workbook,
    nextChangeCount: changeCount,
    blocked: false,
    clearDraft: true,
    changed: false,
    clearSaveError: false,
  };
}

export interface CellCommitResult {
  readonly rejected: boolean;
  readonly changed: boolean;
  readonly nextWorkbook: SheetWorkbookModel;
  readonly nextChangeCount: number;
  readonly clearSaveError: boolean;
}

export function computeCellCommitResult(
  workbook: SheetWorkbookModel,
  sheetId: string,
  cell: SheetCellCoord,
  nextValue: string,
  changeCount: number,
  saveFailed: boolean,
  failedChangeCount: number
): CellCommitResult {
  const result = setWorkbookCellSource(workbook, sheetId, cell, nextValue);
  if (result.rejection) {
    return {
      rejected: true,
      changed: false,
      nextWorkbook: workbook,
      nextChangeCount: changeCount,
      clearSaveError: false,
    };
  }
  if (!result.changed) {
    return {
      rejected: false,
      changed: false,
      nextWorkbook: workbook,
      nextChangeCount: changeCount,
      clearSaveError: false,
    };
  }
  const nextCount = changeCount + 1;
  return {
    rejected: false,
    changed: true,
    nextWorkbook: result.workbook,
    nextChangeCount: nextCount,
    clearSaveError: saveFailed && nextCount !== failedChangeCount,
  };
}

export interface AddSheetResult {
  readonly added: boolean;
  readonly nextWorkbook: SheetWorkbookModel;
  readonly nextChangeCount: number;
  readonly clearSaveError: boolean;
}

export function computeAddSheetResult(
  workbook: SheetWorkbookModel,
  changeCount: number,
  saveFailed: boolean,
  failedChangeCount: number,
  locale: Locale,
  generateSheetId: () => string
): AddSheetResult {
  if (!canAddWorksheet(workbook)) {
    return {
      added: false,
      nextWorkbook: workbook,
      nextChangeCount: changeCount,
      clearSaveError: false,
    };
  }
  const m = getMessages(locale);
  const name = formatMessage(
    m.sheetsNewSheetName,
    { position: workbook.sheets.length + 1 },
    locale
  );
  const added = addWorksheet(
    workbook,
    createEmptyWorksheet(generateSheetId(), name)
  );
  if (!added.added) {
    return {
      added: false,
      nextWorkbook: workbook,
      nextChangeCount: changeCount,
      clearSaveError: false,
    };
  }
  const nextCount = changeCount + 1;
  return {
    added: true,
    nextWorkbook: added.workbook,
    nextChangeCount: nextCount,
    clearSaveError: saveFailed && nextCount !== failedChangeCount,
  };
}

export function runSheetHardwareBackAction(params: {
  readonly cellEditorOpen: boolean;
  readonly conflictOpen: boolean;
  readonly renameOpen: boolean;
  readonly discardOpen: boolean;
  readonly mustAskBeforeLeaving: boolean;
  readonly onBack?: () => void;
  readonly isReloading: boolean;
  readonly isRenaming: boolean;
  readonly isSaving: boolean;
  readonly closeCellEditor: () => void;
  readonly closeConflict: () => void;
  readonly closeRename: () => void;
  readonly closeDiscard: () => void;
  readonly openDiscard: () => void;
}): boolean {
  if (params.cellEditorOpen) {
    params.closeCellEditor();
    return true;
  }
  if (params.conflictOpen) {
    if (!params.isReloading) params.closeConflict();
    return true;
  }
  if (params.renameOpen) {
    if (!params.isRenaming) params.closeRename();
    return true;
  }
  if (params.discardOpen) {
    params.closeDiscard();
    return true;
  }
  if (params.mustAskBeforeLeaving && params.onBack) {
    if (!params.isSaving) params.openDiscard();
    return true;
  }
  if (params.onBack) {
    if (!params.isSaving) params.onBack();
    return true;
  }
  return false;
}
