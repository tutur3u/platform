import { Table2 } from '@tuturuuu/icons/lucide';
import { useCallback, useMemo, useState } from 'react';
import type { ColumnProps } from '../../app/pages';
import { useI18n } from '../../i18n';
import type { ItemApp } from '../../office/calls';
import {
  areSheetsBlank,
  newSheets,
  openSheets,
  sameSheets,
  sheetsMark,
  writeSheets,
} from '../../office/forms';
import { ItemColumn } from '../../office/item-column';
import { type EditorProps, ItemPage } from '../../office/item-page';
import { SheetsWorkbookEditor } from '../../office/sheets/sheets-workbook-editor';
import { useSheetFormulas } from '../../office/sheets/use-sheet-formulas';
import type { SheetsWorkbook } from '../../office/sheets/workbook-model';
import type { SheetsWorkbookLabels } from '../../office/sheets/workbook-types';
import { ItemSide } from './item-side';

const SHEETS: ItemApp<SheetsWorkbook> & { app: 'sheets' } = {
  app: 'sheets',
  kind: 'sheet',
  list: 'sheets',
  longestTitle: 200,
  open: openSheets,
  write: writeSheets,
  same: sameSheets,
  mark: sheetsMark,
  isBlank: areSheetsBlank,
};

export const SheetsColumn = (props: ColumnProps) => (
  <ItemColumn of={SHEETS} icon={Table2} {...props} />
);

export function SheetsView() {
  const { t } = useI18n();
  const blank = useCallback(
    () => newSheets(t('sheets.sheet', { position: 1 })),
    [t]
  );
  return (
    <ItemSide of={SHEETS}>
      <ItemPage of={SHEETS} icon={Table2} editor={Editor} blank={blank} />
    </ItemSide>
  );
}

function Editor({ initial, onDraft }: EditorProps<SheetsWorkbook>) {
  const { t } = useI18n();
  const [workbook, setWorkbook] = useState(initial);
  const evaluate = useSheetFormulas(workbook.sheets);
  const labels = useMemo<SheetsWorkbookLabels>(
    () => ({
      grid: { selectAll: t('sheets.selectAll') },
      formulaBar: {
        nameBox: t('sheets.reference'),
        nameBoxPlaceholder: t('sheets.referenceHint'),
        invalidReference: t('sheets.noReference'),
        formula: t('sheets.formula'),
        formulaPlaceholder: t('sheets.formulaHint'),
      },
      tabs: { tabList: t('sheets.tabs'), addSheet: t('sheets.addTab') },
      cellEditor: t('sheets.cell'),
      undo: t('app.undo'),
      redo: t('sheets.redo'),
      newSheetName: (position) => t('sheets.sheet', { position }),
    }),
    [t]
  );
  return (
    <SheetsWorkbookEditor
      value={workbook}
      onChange={setWorkbook}
      onDraft={onDraft}
      evaluate={evaluate}
      labels={labels}
      className="h-full"
    />
  );
}
