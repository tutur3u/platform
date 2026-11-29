import { OfficeItemList } from '@tuturuuu/ui/office/workspace/office-item-list';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import { getLocale } from 'next-intl/server';
import { listSheets } from './_lib/context';
import { sheetsHref } from './_lib/routes';

export const metadata: Metadata = {
  title: 'Sheets',
  description: 'Workbooks in your Tuturuuu workspace.',
};

interface Props {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<{ cursor?: string | string[] }>;
}

export default async function SheetsHomePage({ params, searchParams }: Props) {
  await connection();
  const [{ wsId: ws }, { cursor: rawCursor }, locale] = await Promise.all([
    params,
    searchParams,
    getLocale(),
  ]);
  const cursor = typeof rawCursor === 'string' ? rawCursor : undefined;
  const { canCreate, items, nextCursor } = await listSheets(ws, cursor);
  const href = sheetsHref(locale, ws);
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8">
      <OfficeItemList
        kind="sheet"
        items={items}
        cursor={cursor}
        nextHref={nextCursor ? href.page(nextCursor) : null}
        createHref={canCreate ? href.create : null}
        itemHrefBase={href.base}
      />
    </div>
  );
}
