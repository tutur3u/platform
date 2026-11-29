import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import {
  createWorksheet,
  hasEditorSchema,
  isSavableRevision,
  parseSheetContent,
} from '@tuturuuu/ui/office/lib/office-content';
import { OfficeUnsupportedContent } from '@tuturuuu/ui/office/workspace/office-editor-notices';
import { OfficeItemHeader } from '@tuturuuu/ui/office/workspace/office-item-header';
import { SheetsItemEditor } from '@tuturuuu/ui/office/workspace/sheets-item-editor';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import { getLocale, getTranslations } from 'next-intl/server';
import { loadSheetsItem } from '../_lib/context';
import { sheetsHref } from '../_lib/routes';

export const metadata: Metadata = { title: 'Workbook' };

interface Props {
  params: Promise<{ wsId: string; itemId: string }>;
}

export default async function SheetsItemPage({ params }: Props) {
  await connection();
  const [{ wsId: ws, itemId }, locale] = await Promise.all([
    params,
    getLocale(),
  ]);
  const [{ wsId, item, access }, t] = await Promise.all([
    loadSheetsItem(ws, itemId),
    getTranslations('office-workspace.sheets_editor'),
  ]);
  const workbook = hasEditorSchema(item, 'sheet')
    ? parseSheetContent(item.content, () => {
        const sheet = createWorksheet(
          crypto.randomUUID(),
          t('new_sheet_name', { position: 1 })
        );
        return { sheets: [sheet], activeSheetId: sheet.id };
      })
    : null;
  const readOnly = !access.canEdit || !isSavableRevision(item.revision);

  return (
    <div className="flex min-h-dvh flex-col px-4 py-4 md:px-6">
      <OfficeItemHeader title={item.title} readOnly={readOnly} />
      {workbook === null ? (
        <OfficeUnsupportedContent />
      ) : (
        <SheetsItemEditor
          wsId={wsId}
          itemId={item.id}
          revision={item.revision}
          initialValue={workbook}
          readOnly={readOnly}
          latestHref={withAppBase(sheetsHref(locale, ws).item(item.id))}
        />
      )}
    </div>
  );
}
