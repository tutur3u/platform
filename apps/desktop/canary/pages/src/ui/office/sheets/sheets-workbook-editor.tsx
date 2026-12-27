import { AxisModel } from './core/grid.ts';
import { Redo2, Undo2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef } from 'react';
import { SheetCellEditor } from './sheet-cell-editor';
import { SheetFormulaBar } from './sheet-formula-bar';
import { SheetGrid } from './sheet-grid';
import { isWaiting } from './sheet-grid-keyboard';
import { type SheetEditMove, selectionReference } from './sheet-reference';
import { SheetTabs } from './sheet-tabs';
import { SheetsCellNoteLine, SheetsCellValue } from './sheets-cell-display';
import type { SheetCellAddress, SheetGridHandle } from './types';
import { useSheetsWorkbook } from './use-sheets-workbook';
import { cellSource, isLiteralCell, setCellSource } from './workbook-model';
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
    readOnly = false,
    onDraft,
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
  // What is typed into a cell belongs to the workbook before Enter, so a quit loses nothing.
  const written = useMemo(
    () =>
      editing
        ? setCellSource(workbook, editing.sheetId, editing.cell, editing.draft)
        : workbook,
    [workbook, editing]
  );
  useEffect(() => onDraft?.(written), [written, onDraft]);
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

  // Another sheet has a grid of its own, which is there only after the next drawing.
  const goal = useRef<SheetCellAddress>(undefined);
  useEffect(() => {
    if (!goal.current) return;
    gridRef.current?.scrollToCell(goal.current);
    gridRef.current?.focus();
    goal.current = undefined;
  });
  const step = (direction: 'undo' | 'redo') => {
    goal.current = book[direction]()?.focus;
    if (!goal.current) focusGrid();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // A text field undoes its own letters.
    if (event.target instanceof HTMLInputElement && !isWaiting(event.target))
      return;
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    step(key === 'y' || event.shiftKey ? 'redo' : 'undo');
  };

  return (
    <div
      className={cn('flex min-h-0 flex-col bg-background', className)}
      onKeyDown={onKeyDown}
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
        {!readOnly &&
          (['undo', 'redo'] as const).map((direction) => {
            const Icon = direction === 'undo' ? Undo2 : Redo2;
            return (
              <Button
                key={direction}
                size="icon"
                variant="ghost"
                className="size-8 shrink-0"
                aria-label={labels[direction]}
                title={labels[direction]}
                disabled={!(direction === 'undo' ? book.canUndo : book.canRedo)}
                onClick={() => step(direction)}
              >
                <Icon aria-hidden="true" className="size-4" />
              </Button>
            );
          })}
        {toolbar}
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
            readOnly
              ? undefined
              : (place) => (
                  <SheetCellEditor
                    {...place}
                    isOpen={editsHere?.origin === 'cell'}
                    value={editsHere?.draft ?? ''}
                    onStart={(letters) => {
                      book.beginCellEdit(selection.focus, letters);
                      gridRef.current?.scrollToCell(selection.focus);
                    }}
                    onChange={book.changeDraft}
                    onCommit={commit}
                    onCancel={book.cancel}
                    onDone={focusGrid}
                    label={labels.cellEditor}
                    closedLabel={sheet.name}
                  />
                )
          }
        />
      </div>
      <SheetsCellNoteLine value={display(selection.focus)} />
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
