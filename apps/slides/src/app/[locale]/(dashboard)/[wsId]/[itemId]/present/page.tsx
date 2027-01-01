import { Presentation } from '@tuturuuu/icons';
import { parseMarkdownDeck } from '@tuturuuu/office-slides-core/markdown';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import {
  hasEditorSchema,
  isSavableRevision,
  parseSlidesContent,
} from '@tuturuuu/ui/office/lib/office-content';
import { OfficeUnsupportedContent } from '@tuturuuu/ui/office/workspace/office-editor-notices';
import { OfficeItemHeader } from '@tuturuuu/ui/office/workspace/office-item-header';
import { SlidesItemPresenter } from '@tuturuuu/ui/office/workspace/slides-item-presenter';
import type { Metadata } from '@tuturuuu/start-bridge/next';
import Link from '@tuturuuu/start-bridge/next/link';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { getTranslations } from 'next-intl/server';
import { loadSlidesItem } from '../../_lib/context';
import { initialSlideIndex, slidesHref } from '../../_lib/routes';

export const metadata: Metadata = { title: 'Present' };

interface Props {
  params: Promise<{ wsId: string; itemId: string }>;
  searchParams: Promise<{ slide?: string | string[] }>;
}

export default async function SlidesPresentPage({
  params,
  searchParams,
}: Props) {
  await connection();
  const [{ wsId: ws, itemId }, { slide }] = await Promise.all([
    params,
    searchParams,
  ]);
  const [{ item, access }, t] = await Promise.all([
    loadSlidesItem(ws, itemId),
    getTranslations('office-workspace.presenter_route'),
  ]);
  const source = hasEditorSchema(item, 'slides')
    ? parseSlidesContent(item.content)
    : null;
  const slides = source === null ? null : parseMarkdownDeck(source);
  const readOnly = !access.canEdit || !isSavableRevision(item.revision);
  const editorHref = slidesHref(ws).item(item.id);

  return (
    <div className="flex min-h-dvh flex-col px-4 py-4 md:px-6">
      <OfficeItemHeader title={item.title} readOnly={readOnly} />
      {slides === null ? (
        <OfficeUnsupportedContent />
      ) : slides.length === 0 ? (
        <Empty
          icon={Presentation}
          title={t('empty_title')}
          description={readOnly ? undefined : t('empty_description')}
          action={
            <Button asChild variant="outline">
              <Link href={editorHref}>{t('back_to_deck')}</Link>
            </Button>
          }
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
}
