import { OfficeNewItemForm } from '@tuturuuu/ui/office/workspace/office-new-item-form';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getLocale, getTranslations } from 'next-intl/server';
import { loadSlidesWorkspace } from '../_lib/context';
import { slidesHref } from '../_lib/routes';

export const metadata: Metadata = { title: 'New deck' };

export default async function NewSlidesPage({
  params,
}: {
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  const [{ wsId: ws }, locale] = await Promise.all([params, getLocale()]);
  const [{ wsId, canCreate }, t] = await Promise.all([
    loadSlidesWorkspace(ws),
    getTranslations('office-workspace.slides'),
  ]);
  if (!canCreate) notFound();
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-6 md:px-8">
      <h1 className="font-semibold text-2xl">{t('new')}</h1>
      <OfficeNewItemForm
        wsId={wsId}
        kind="slides"
        itemHrefBase={slidesHref(locale, ws).base}
      />
    </div>
  );
}
