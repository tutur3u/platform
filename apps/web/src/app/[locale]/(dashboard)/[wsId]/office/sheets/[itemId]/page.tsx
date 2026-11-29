import { connection } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getTranslations } from 'next-intl/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import { OfficeUnsupportedContent } from '@tuturuuu/ui/office/workspace/office-editor-notices';
import { OfficeItemHeader } from '../../_components/office-item-header';
import { SheetsItemEditor } from '@tuturuuu/ui/office/workspace/sheets-item-editor';
import {
  createWorksheet,
  hasEditorSchema,
  isSavableRevision,
  parseSheetContent,
} from '@tuturuuu/ui/office/lib/office-content';
import {
  loadOfficeKindItem,
  requireOfficeKind,
} from '../../_lib/office-server';

interface Props {
  params: Promise<{ wsId: string; itemId: string }>;
}

export default async function OfficeSheetsItemPage({ params }: Props) {
  await connection();

  return (
    <WorkspaceWrapper<{ wsId: string; itemId: string }> params={params}>
      {async ({ wsId, itemId }) => {
        await requireOfficeKind(wsId, 'sheet');
        const [{ item, access }, t] = await Promise.all([
          loadOfficeKindItem(wsId, 'sheet', itemId),
          getTranslations('office-workspace.sheets_editor'),
        ]);
        const workbook = hasEditorSchema(item, 'sheet')
          ? parseSheetContent(item.content, () => {
              const sheet = createWorksheet(
                randomUUID(),
                t('new_sheet_name', { position: 1 })
              );
              return { sheets: [sheet], activeSheetId: sheet.id };
            })
          : null;
        const readOnly = !access.canEdit || !isSavableRevision(item.revision);
        const latestHref = `/${wsId}/office/sheets/${encodeURIComponent(item.id)}`;

        return (
          <div className="flex min-h-[calc(100dvh-8rem)] flex-col">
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
                latestHref={latestHref}
              />
            )}
          </div>
        );
      }}
    </WorkspaceWrapper>
  );
}
