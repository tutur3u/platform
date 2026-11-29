import { connection } from 'next/server';
import { MonitorPlay } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import { OfficeUnsupportedContent } from '@tuturuuu/ui/office/workspace/office-editor-notices';
import { OfficeItemHeader } from '../../_components/office-item-header';
import { SlidesItemEditor } from '@tuturuuu/ui/office/workspace/slides-item-editor';
import {
  hasEditorSchema,
  isSavableRevision,
  parseSlidesContent,
} from '@tuturuuu/ui/office/lib/office-content';
import {
  loadOfficeKindItem,
  requireOfficeKind,
} from '../../_lib/office-server';

interface Props {
  params: Promise<{ wsId: string; itemId: string }>;
}

export default async function OfficeSlidesItemPage({ params }: Props) {
  await connection();

  return (
    <WorkspaceWrapper<{ wsId: string; itemId: string }> params={params}>
      {async ({ wsId, itemId }) => {
        await requireOfficeKind(wsId, 'slides');
        const [{ item, access }, t] = await Promise.all([
          loadOfficeKindItem(wsId, 'slides', itemId),
          getTranslations('office-workspace.presenter_route'),
        ]);
        const source = hasEditorSchema(item, 'slides')
          ? parseSlidesContent(item.content)
          : null;
        const readOnly = !access.canEdit || !isSavableRevision(item.revision);
        const latestHref = `/${wsId}/office/slides/${encodeURIComponent(item.id)}`;

        return (
          <div className="flex min-h-[calc(100dvh-8rem)] flex-col">
            <OfficeItemHeader
              title={item.title}
              readOnly={readOnly}
              action={
                // A new tab keeps any unsaved draft open in this one.
                source === null ? null : (
                  <Button asChild size="sm" variant="outline">
                    <Link
                      href={`${latestHref}/present`}
                      target="_blank"
                      rel="noopener"
                    >
                      <MonitorPlay aria-hidden />
                      {t('open')}
                    </Link>
                  </Button>
                )
              }
            />
            {source === null ? (
              <OfficeUnsupportedContent />
            ) : (
              <SlidesItemEditor
                wsId={wsId}
                itemId={item.id}
                revision={item.revision}
                initialSource={source}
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
