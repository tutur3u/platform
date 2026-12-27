import { rectRange } from './core/grid.ts';
import { useRef, useState } from 'react';
import {
  referenceSelection,
  type SheetEditMove,
  stepSelection,
} from './sheet-reference';
import type { SheetCellAddress, SheetSelection } from './types';
import { NO_HISTORY, recorded, stepped } from './workbook-history';
import {
  activeWorksheet,
  addWorksheet,
  cellSource,
  clearRange,
  createWorksheet,
  type SheetsWorkbook,
  type SheetsWorksheetBounds,
  setActiveWorksheet,
  type SheetsWorksheet,
  setCellSource,
} from './workbook-model';

export interface SheetsEditing {
  readonly sheetId: string;
  readonly cell: SheetCellAddress;
  readonly draft: string;
  /** Where typing happens: the in-cell editor or the formula bar. */
  readonly origin: 'cell' | 'formula';
}

export type SheetsWorkbookSource =
  | {
      readonly value: SheetsWorkbook;
      readonly onChange: (workbook: SheetsWorkbook) => void;
      readonly initialValue?: never;
    }
  | {
      readonly initialValue: SheetsWorkbook;
      readonly onChange?: (workbook: SheetsWorkbook) => void;
      readonly value?: never;
    };

export interface UseSheetsWorkbookOptions {
  readonly source: SheetsWorkbookSource;
  readonly readOnly: boolean;
  readonly createSheetId: () => string;
  readonly newSheetName: (position: number) => string;
  readonly newSheetBounds?: SheetsWorksheetBounds;
}

const ORIGIN: SheetSelection = {
  anchor: { column: 0, row: 0 },
  focus: { column: 0, row: 0 },
};

/** Workbook document plus per-sheet selection and the pending cell edit. */
export function useSheetsWorkbook(options: UseSheetsWorkbookOptions) {
  const { source, readOnly } = options;
  const [inner, setInner] = useState(source.initialValue);
  const workbook = source.value ?? inner;
  if (!workbook) throw new RangeError('workbook value is required');
  const sheet = activeWorksheet(workbook);
  const [selections, setSelections] = useState<Record<string, SheetSelection>>(
    {}
  );
  const [editing, setEditingState] = useState<SheetsEditing | null>(null);
  // Mirrors `editing` so a blur after Enter cannot commit the same edit twice.
  const editingRef = useRef<SheetsEditing | null>(null);
  const setEditing = (next: SheetsEditing | null) => {
    editingRef.current = next;
    setEditingState(next);
  };

  const raw = selections[sheet.id] ?? ORIGIN;
  const inBounds = (cell: SheetCellAddress) =>
    cell.column < sheet.columnCount && cell.row < sheet.rowCount;
  const selection = inBounds(raw.anchor) && inBounds(raw.focus) ? raw : ORIGIN;

  const [history, setHistory] = useState(NO_HISTORY);

  const show = (next: SheetsWorkbook) => {
    if (next === workbook) return;
    if (source.value === undefined) setInner(next);
    source.onChange?.(next);
  };
  const update = (next: SheetsWorkbook) => {
    // Looking at another sheet is no step.
    if (next.sheets !== workbook.sheets)
      setHistory(recorded(history, workbook, { sheetId: sheet.id, selection }));
    show(next);
  };
  const select = (next: SheetSelection, sheetId = sheet.id) =>
    setSelections((current) => ({ ...current, [sheetId]: next }));

  /** Ends the pending edit and returns `base` with its draft stored. */
  const flush = (base: SheetsWorkbook) => {
    const pending = editingRef.current;
    if (!pending) return base;
    setEditing(null);
    return setCellSource(base, pending.sheetId, pending.cell, pending.draft);
  };

  /** One step back or forward. What is still being typed is the last change. */
  const step = (direction: 'undo' | 'redo'): SheetSelection | null => {
    if (readOnly) return null;
    const pending = editingRef.current;
    const present = flush(workbook);
    const before =
      pending && present !== workbook
        ? recorded(history, workbook, {
            sheetId: pending.sheetId,
            selection: { anchor: pending.cell, focus: pending.cell },
          })
        : history;
    const next = stepped(before, present, direction);
    if (!next) {
      // Nothing to do again, but the edit has ended all the same.
      setHistory(before);
      show(present);
      return null;
    }
    setHistory(next.history);
    show(next.workbook);
    select(next.place.selection, next.place.sheetId);
    return next.place.selection;
  };

  /** Stores the pending edit, then returns the moved selection, if any. */
  const commit = (move: SheetEditMove): SheetSelection | null => {
    const pending = editingRef.current;
    update(flush(workbook));
    if (move === 'none' || (pending && pending.sheetId !== sheet.id)) {
      return null;
    }
    const next = stepSelection(pending?.cell ?? selection.focus, move, sheet);
    select(next);
    return next;
  };

  const beginEdit = (
    cell: SheetCellAddress,
    origin: SheetsEditing['origin'],
    draft = cellSource(sheet, cell)
  ) => {
    if (readOnly) return;
    setEditing({ sheetId: sheet.id, cell, draft, origin });
  };

  return {
    workbook,
    finishEdit: () => {
      const next = flush(workbook);
      update(next);
      return next;
    },
    sheet,
    selection,
    editing,
    formulaText:
      editing?.sheetId === sheet.id
        ? editing.draft
        : cellSource(sheet, selection.focus),
    changeSelection: (next: SheetSelection) => {
      update(flush(workbook));
      select(next);
    },
    navigate: (reference: string) => {
      const next = referenceSelection(reference, sheet);
      if (!next) return null;
      update(flush(workbook));
      select(next);
      return next;
    },
    beginCellEdit: (cell: SheetCellAddress, initialText?: string) =>
      beginEdit(cell, 'cell', initialText),
    changeDraft: (draft: string) => {
      const pending = editingRef.current;
      if (pending) setEditing({ ...pending, draft });
      else beginEdit(selection.focus, 'formula', draft);
    },
    commit,
    undo: () => step('undo'),
    redo: () => step('redo'),
    canUndo: !readOnly && (history.past.length > 0 || editing !== null),
    canRedo: !readOnly && history.future.length > 0 && editing === null,
    cancel: () => setEditing(null),
    clear: (target: SheetSelection) => {
      if (readOnly) return;
      const range = rectRange(target.anchor, target.focus);
      update(clearRange(workbook, sheet.id, range));
    },
    selectSheet: (sheetId: string) => {
      update(setActiveWorksheet(flush(workbook), sheetId));
    },
    addSheet: readOnly
      ? undefined
      : () => {
          const name = options.newSheetName(workbook.sheets.length + 1);
          const created = createWorksheet(
            options.createSheetId(),
            name,
            options.newSheetBounds
          );
          update(addWorksheet(flush(workbook), created));
        },
    /** Adds imported sheets in one update; absent when read-only. */
    importSheet: readOnly
      ? undefined
      : (imported: readonly SheetsWorksheet[]) => {
          update(imported.reduce(addWorksheet, flush(workbook)));
        },
  };
}
