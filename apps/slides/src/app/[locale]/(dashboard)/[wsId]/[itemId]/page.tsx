import { MonitorPlay } from '@tuturuuu/icons';
import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import { Button } from '@tuturuuu/ui/button';
import {
  hasEditorSchema,
  isSavableRevision,
  parseSlidesContent,
} from '@tuturuuu/ui/office/lib/office-content';
import { OfficeUnsupportedContent } from '@tuturuuu/ui/office/workspace/office-editor-notices';
import { OfficeItemHeader } from '@tuturuuu/ui/office/workspace/office-item-header';
import { SlidesItemEditor } from '@tuturuuu/ui/office/workspace/slides-item-editor';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { getLocale, getTranslations } from 'next-intl/server';
import { loadSlidesItem } from '../_lib/context';
import { slidesHref } from '../_lib/routes';

export const metadata: Metadata = { title: 'Deck' };

interface Props {
  params: Promise<{ wsId: string; itemId: string }>;
}

export default async function SlidesItemPage({ params }: Props) {
  await connection();
  const [{ wsId: ws, itemId }, locale] = await Promise.all([
    params,
    getLocale(),
  ]);
  const [{ wsId, item, access }, t] = await Promise.all([
    loadSlidesItem(ws, itemId),
    getTranslations('office-workspace.presenter_route'),
  ]);
  const source = hasEditorSchema(item, 'slides')
    ? parseSlidesContent(item.content)
    : null;
  const readOnly = !access.canEdit || !isSavableRevision(item.revision);
  const href = slidesHref(locale, ws);

  return (
    <div className="flex min-h-dvh flex-col px-4 py-4 md:px-6">
      <OfficeItemHeader
        title={item.title}
        readOnly={readOnly}
        action={
          // A new tab keeps any unsaved draft open in this one.
          source === null ? null : (
            <Button asChild size="sm" variant="outline">
              <Link href={href.present(item.id)} target="_blank" rel="noopener">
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
          latestHref={withAppBase(href.item(item.id))}
        />
      )}
    </div>
  );
}
