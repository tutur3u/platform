import { Presentation } from '@tuturuuu/icons';
import { Empty } from '@tuturuuu/ui/empty';
import { OfficeItemList } from '@tuturuuu/ui/office/workspace/office-item-list';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import { getLocale, getTranslations } from 'next-intl/server';
import { listSlidesOrNotEnabled } from './_lib/context';
import { slidesHref } from './_lib/routes';

export const metadata: Metadata = {
  title: 'Slides',
  description: 'Decks in your Tuturuuu workspace.',
};

interface Props {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<{ cursor?: string | string[] }>;
}

export default async function SlidesHomePage({ params, searchParams }: Props) {
  await connection();
  const [{ wsId: ws }, { cursor: rawCursor }, locale] = await Promise.all([
    params,
    searchParams,
    getLocale(),
  ]);
  const cursor = typeof rawCursor === 'string' ? rawCursor : undefined;
  const result = await listSlidesOrNotEnabled(ws, cursor);
  if (result.status === 'not_enabled') {
    const t = await getTranslations('office-workspace.slides');
    return (
      <div className="mx-auto flex min-h-[60vh] w-full max-w-lg flex-col justify-center px-4 py-12">
        <Empty
          icon={Presentation}
          title={t('not_enabled_title')}
          description={t('not_enabled_description')}
          headingLevel={2}
        />
      </div>
    );
  }
  const { canCreate, items, nextCursor } = result;
  const href = slidesHref(locale, ws);
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8">
      <OfficeItemList
        kind="slides"
        items={items}
        cursor={cursor}
        nextHref={nextCursor ? href.page(nextCursor) : null}
        createHref={canCreate ? href.create : null}
        itemHrefBase={href.base}
      />
    </div>
  );
}
