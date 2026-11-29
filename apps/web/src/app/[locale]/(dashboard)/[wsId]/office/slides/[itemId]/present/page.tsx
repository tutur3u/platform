import { connection } from 'next/server';
import { Presentation } from '@tuturuuu/icons';
import { parseMarkdownDeck } from '@tuturuuu/office-slides-core/markdown';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import { OfficeUnsupportedContent } from '@tuturuuu/ui/office/workspace/office-editor-notices';
import { OfficeItemHeader } from '../../../_components/office-item-header';
import { SlidesItemPresenter } from '@tuturuuu/ui/office/workspace/slides-item-presenter';
import {
  hasEditorSchema,
  isSavableRevision,
  parseSlidesContent,
} from '@tuturuuu/ui/office/lib/office-content';
import {
  loadOfficeKindItem,
  requireOfficeKind,
} from '../../../_lib/office-server';

interface Props {
  params: Promise<{ wsId: string; itemId: string }>;
  searchParams: Promise<{ slide?: string | string[] }>;
}

/** 1-based `?slide=` to a zero-based index; anything else opens slide 1. */
function initialSlideIndex(slide: string | string[] | undefined): number {
  const position = typeof slide === 'string' ? Number(slide) : Number.NaN;
  return Number.isSafeInteger(position) && position > 0 ? position - 1 : 0;
}

export default async function OfficeSlidesPresentPage({
  params,
  searchParams,
}: Props) {
  await connection();

  return (
    <WorkspaceWrapper<{ wsId: string; itemId: string }> params={params}>
      {async ({ wsId, itemId }) => {
        await requireOfficeKind(wsId, 'slides');
        const [{ item, access }, { slide }, t] = await Promise.all([
          loadOfficeKindItem(wsId, 'slides', itemId),
          searchParams,
          getTranslations('office-workspace.presenter_route'),
        ]);
        const source = hasEditorSchema(item, 'slides')
          ? parseSlidesContent(item.content)
          : null;
        const slides = source === null ? null : parseMarkdownDeck(source);
        const readOnly = !access.canEdit || !isSavableRevision(item.revision);
        const editorHref = `/${wsId}/office/slides/${encodeURIComponent(item.id)}`;
        const backToEditor = (
          <Button asChild variant="outline">
            <Link href={editorHref}>{t('back_to_deck')}</Link>
          </Button>
        );

        return (
          <div className="flex min-h-[calc(100dvh-8rem)] flex-col">
            <OfficeItemHeader title={item.title} readOnly={readOnly} />
            {slides === null ? (
              <OfficeUnsupportedContent />
            ) : slides.length === 0 ? (
              <Empty
                icon={Presentation}
                title={t('empty_title')}
                description={readOnly ? undefined : t('empty_description')}
                action={backToEditor}
                headingLevel={2}
                dashed
              />
            ) : (
              <SlidesItemPresenter
                slides={slides}
                initialIndex={initialSlideIndex(slide)}
                editorHref={editorHref}
              />
            )}
          </div>
        );
      }}
    </WorkspaceWrapper>
  );
}
