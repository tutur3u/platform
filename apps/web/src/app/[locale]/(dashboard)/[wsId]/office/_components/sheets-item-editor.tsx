'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { SheetsWorkbookEditor } from '@/components/office/sheets/sheets-workbook-editor';
import { useSheetFormulas } from '@/components/office/sheets/use-sheet-formulas';
import type { SheetsWorkbook } from '@/components/office/sheets/workbook-model';
import type { SheetsSaveAdapter } from '@/components/office/sheets/workbook-types';
import {
  OFFICE_EDITOR_KINDS,
  serializeSheetContent,
} from '../_lib/office-content';
import { OfficeAssistDialog } from './office-assist-dialog';
import { OfficeConflictNotice } from './office-editor-notices';
import { useSheetsWorkbookLabels } from './use-office-editor-labels';
import { useOfficeRevisionSave } from './use-office-revision-save';

export interface SheetsItemEditorProps {
  readonly wsId: string;
  readonly itemId: string;
  readonly revision: number;
  /** Parsed on the server so sheet ids match between render passes. */
  readonly initialValue: SheetsWorkbook;
  readonly readOnly: boolean;
  readonly latestHref: string;
}

export function SheetsItemEditor({
  wsId,
  itemId,
  revision,
  initialValue,
  readOnly,
  latestHref,
}: SheetsItemEditorProps) {
  const [workbook, setWorkbook] = useState(initialValue);
  const evaluate = useSheetFormulas(workbook.sheets);
  const labels = useSheetsWorkbookLabels();
  const t = useTranslations('office-workspace.sheets_editor.file');
  const { save, conflict } = useOfficeRevisionSave({
    wsId,
    itemId,
    revision,
    schemaVersion: OFFICE_EDITOR_KINDS.sheet.schemaVersion,
    readOnly,
  });
  const saveAdapter = useMemo<SheetsSaveAdapter | undefined>(
    () =>
      save && {
        save: (workbook, { signal }) =>
          save(serializeSheetContent(workbook), signal),
      },
    [save]
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {conflict ? <OfficeConflictNotice latestHref={latestHref} /> : null}
      {!readOnly && (
        <div className="mb-2 flex justify-end print:hidden">
          <OfficeAssistDialog
            wsId={wsId}
            itemId={itemId}
            kind="sheets_formula"
          />
        </div>
      )}
      <SheetsWorkbookEditor
        value={workbook}
        onChange={setWorkbook}
        evaluate={evaluate}
        labels={labels}
        saveAdapter={saveAdapter}
        readOnly={readOnly}
        fileTransfer={{
          labels: {
            menu: t('menu'),
            working: t('working'),
            importFile: t('import_file'),
            exportCsv: t('export_csv'),
            exportXlsx: t('export_xlsx'),
            errors: {
              'input-bytes': t('errors.input_bytes'),
              'output-bytes': t('errors.output_bytes'),
              dimensions: t('errors.dimensions'),
              value: t('errors.value'),
              'csv-parse': t('errors.csv_parse'),
              'xlsx-archive': t('errors.xlsx_archive'),
              unknown: t('errors.unknown'),
            },
          },
        }}
        className="min-h-0 flex-1"
      />
    </div>
  );
}
