'use client';

import { AxisModel } from '@tuturuuu/office-sheets-core/grid';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useId, useMemo, useRef } from 'react';
import { SheetCellEditor } from './sheet-cell-editor';
import { SheetFormulaBar } from './sheet-formula-bar';
import { SheetGrid } from './sheet-grid';
import { type SheetEditMove, selectionReference } from './sheet-reference';
import { SheetTabs } from './sheet-tabs';
import { SheetsSaveButton } from './sheets-save-button';
import type { SheetCellAddress, SheetGridHandle } from './types';
import { useSheetsSave } from './use-sheets-save';
import {
  type SheetsWorkbookSource,
  useSheetsWorkbook,
} from './use-sheets-workbook';
import { cellSource, type SheetsWorksheetBounds } from './workbook-model';
import type {
  SheetsCellDisplay,
  SheetsEvaluator,
  SheetsSaveAdapter,
  SheetsWorkbookLabels,
} from './workbook-types';

export type SheetsWorkbookEditorProps = SheetsWorkbookSource & {
  readonly labels: SheetsWorkbookLabels;
  /** Computes displayed values; without it cells show their raw source. */
  readonly evaluate?: SheetsEvaluator;
  /** Enables the save control and Ctrl/Cmd+S. */
  readonly saveAdapter?: SheetsSaveAdapter;
  readonly readOnly?: boolean;
  readonly createSheetId?: () => string;
  readonly newSheetBounds?: SheetsWorksheetBounds;
  readonly defaultColumnWidth?: number;
  readonly defaultRowHeight?: number;
  /** Extra toolbar content, placed before the save control. */
  readonly toolbar?: ReactNode;
  readonly className?: string;
};

/** Formula bar, sparse grid and sheet tabs over one controlled workbook. */
export function SheetsWorkbookEditor(props: SheetsWorkbookEditorProps) {
  const {
    labels,
    evaluate,
    saveAdapter,
    readOnly = false,
    createSheetId = () => crypto.randomUUID(),
    newSheetBounds,
    defaultColumnWidth = 96,
    defaultRowHeight = 24,
    toolbar,
    className,
  } = props;
  const panelId = useId();
  const gridRef = useRef<SheetGridHandle>(null);
  const book = useSheetsWorkbook({
    source: props,
    readOnly,
    createSheetId,
    newSheetName: labels.newSheetName,
    newSheetBounds,
  });
  const { workbook, sheet, selection, editing } = book;
  const saving = useSheetsSave(
    workbook,
    readOnly ? undefined : saveAdapter,
    editing !== null
  );
  const save = () => {
    if (saving.save && saving.state.status !== 'saving') {
      void saving.save(book.finishEdit());
    }
  };
  const { columnCount, rowCount } = sheet;
  const axes = useMemo(
    () => ({
      columns: new AxisModel({
        axis: 'column',
        defaultSize: defaultColumnWidth,
        maxIndex: columnCount - 1,
      }),
      rows: new AxisModel({
        axis: 'row',
        defaultSize: defaultRowHeight,
        maxIndex: rowCount - 1,
      }),
    }),
    [columnCount, rowCount, defaultColumnWidth, defaultRowHeight]
  );

  const editsHere = editing?.sheetId === sheet.id ? editing : null;
  const isEditing = (cell: SheetCellAddress) =>
    editsHere?.cell.column === cell.column && editsHere.cell.row === cell.row;
  const display = (cell: SheetCellAddress): SheetsCellDisplay => {
    if (editsHere && isEditing(cell)) {
      return { kind: 'value', text: editsHere.draft };
    }
    const raw = cellSource(sheet, cell);
    if (!raw || !evaluate) return { kind: 'value', text: raw };
    return evaluate({ workbook, sheet, cell, source: raw });
  };
  const focusGrid = () => gridRef.current?.focus();
  const commit = (move: SheetEditMove) => {
    const next = book.commit(move);
    if (next) gridRef.current?.scrollToCell(next.focus);
  };

  return (
    <div
      className={cn('flex min-h-0 flex-col bg-background', className)}
      onKeyDown={(event) => {
        const command = event.metaKey || event.ctrlKey;
        if (!command || event.key.toLowerCase() !== 's' || !saving.save) return;
        event.preventDefault();
        save();
      }}
    >
      <div className="flex items-center gap-2 border-border border-b pe-2">
        <SheetFormulaBar
          className="min-w-0 flex-1 border-b-0"
          reference={selectionReference(selection)}
          onNavigate={(reference) => {
            const next = book.navigate(reference);
            if (next) gridRef.current?.scrollToCell(next.focus);
            return next !== null;
          }}
          value={book.formulaText}
          onChange={book.changeDraft}
          onCommit={commit}
          onCancel={book.cancel}
          onDone={focusGrid}
          readOnly={readOnly}
          labels={labels.formulaBar}
        />
        {toolbar}
        {saving.save ? (
          <SheetsSaveButton
            state={saving.state}
            onSave={save}
            labels={labels.save}
          />
        ) : null}
      </div>
      <div
        id={panelId}
        role="tabpanel"
        aria-label={sheet.name}
        className="flex min-h-0 flex-1 flex-col"
      >
        <SheetGrid
          key={sheet.id}
          ref={gridRef}
          className="flex-1"
          columns={axes.columns}
          rows={axes.rows}
          selection={selection}
          onSelectionChange={book.changeSelection}
          labels={{ ...labels.grid, grid: sheet.name }}
          getCellText={(cell) => display(cell).text}
          renderCell={({ cell }) => {
            const shown = display(cell);
            return shown.kind === 'error' ? (
              <span className="text-destructive">{shown.text}</span>
            ) : (
              shown.text
            );
          }}
          onEditRequest={readOnly ? undefined : book.beginCellEdit}
          onClearRequest={readOnly ? undefined : book.clear}
          editor={
            editsHere?.origin === 'cell' ? (
              <SheetCellEditor
                value={editsHere.draft}
                onChange={book.changeDraft}
                onCommit={commit}
                onCancel={book.cancel}
                onDone={focusGrid}
                label={labels.cellEditor}
              />
            ) : undefined
          }
        />
      </div>
      <SheetTabs
        tabs={workbook.sheets}
        activeId={sheet.id}
        onSelect={book.selectSheet}
        onAdd={book.addSheet}
        panelId={panelId}
        labels={labels.tabs}
      />
    </div>
  );
}
