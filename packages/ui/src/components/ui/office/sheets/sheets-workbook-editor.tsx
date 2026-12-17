'use client';

import { AxisModel } from '@tuturuuu/office-sheets-core/grid';
import { cn } from '@tuturuuu/utils/format';
import { useId, useMemo, useRef } from 'react';
import { useUnsavedChange } from '../hooks/use-unsaved-change';
import { SheetCellEditor } from './sheet-cell-editor';
import { SheetFormulaBar } from './sheet-formula-bar';
import { SheetGrid } from './sheet-grid';
import { type SheetEditMove, selectionReference } from './sheet-reference';
import { SheetTabs } from './sheet-tabs';
import { SheetsCellValue } from './sheets-cell-display';
import { SheetsFileMenu } from './sheets-file-menu';
import { SheetsSaveButton } from './sheets-save-button';
import type { SheetCellAddress, SheetGridHandle } from './types';
import { useSheetsSave } from './use-sheets-save';
import { useSheetsWorkbook } from './use-sheets-workbook';
import { cellSource, isLiteralCell } from './workbook-model';
import type {
  SheetsCellDisplay,
  SheetsWorkbookEditorProps,
} from './workbook-types';

export type { SheetsWorkbookEditorProps } from './workbook-types';

/** Formula bar, sparse grid and sheet tabs over one controlled workbook. */
export function SheetsWorkbookEditor(props: SheetsWorkbookEditorProps) {
  const {
    labels,
    evaluate,
    saveAdapter,
    readOnly = false,
    onUnsavedChange,
    createSheetId = () => crypto.randomUUID(),
    newSheetBounds,
    fileTransfer,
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
  useUnsavedChange(saving.unsaved, onUnsavedChange);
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
    if (!raw || !evaluate || isLiteralCell(sheet, cell)) {
      return { kind: 'value', text: raw };
    }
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
          // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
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
        {fileTransfer ? (
          <SheetsFileMenu
            {...fileTransfer}
            snapshot={book.finishEdit}
            onImport={book.importSheet}
            createSheetId={createSheetId}
            newSheetName={labels.newSheetName}
            newSheetBounds={newSheetBounds}
          />
        ) : null}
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
          renderCell={({ cell }) => <SheetsCellValue value={display(cell)} />}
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
