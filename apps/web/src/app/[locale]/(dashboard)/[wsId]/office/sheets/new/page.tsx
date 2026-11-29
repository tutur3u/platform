import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import { OfficeNewItemForm } from '@tuturuuu/ui/office/workspace/office-new-item-form';
import { requireOfficeKind } from '../../_lib/office-server';

interface Props {
  params: Promise<{ wsId: string }>;
}

export default async function OfficeNewSheetsPage({ params }: Props) {
  await connection();

  return (
    <WorkspaceWrapper params={params}>
      {async ({ wsId }) => {
        await requireOfficeKind(wsId, 'sheet');
        const t = await getTranslations('office-workspace.sheet');
        return (
          <div className="flex flex-col gap-4">
            <h1 className="font-semibold text-2xl">{t('new')}</h1>
            <OfficeNewItemForm
              wsId={wsId}
              kind="sheet"
              itemHrefBase={`/${wsId}/office/sheets`}
            />
          </div>
        );
      }}
    </WorkspaceWrapper>
  );
}
