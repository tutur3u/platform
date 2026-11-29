import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import { OfficeNewItemForm } from '@tuturuuu/ui/office/workspace/office-new-item-form';
import { requireOfficeKind } from '../../_lib/office-server';

interface Props {
  params: Promise<{ wsId: string }>;
}

export default async function OfficeNewSlidesPage({ params }: Props) {
  await connection();

  return (
    <WorkspaceWrapper params={params}>
      {async ({ wsId }) => {
        await requireOfficeKind(wsId, 'slides');
        const t = await getTranslations('office-workspace.slides');
        return (
          <div className="flex flex-col gap-4">
            <h1 className="font-semibold text-2xl">{t('new')}</h1>
            <OfficeNewItemForm
              wsId={wsId}
              kind="slides"
              itemHrefBase={`/${wsId}/office/slides`}
            />
          </div>
        );
      }}
    </WorkspaceWrapper>
  );
}
