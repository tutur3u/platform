import { OfficeNewItemForm } from '@tuturuuu/ui/office/workspace/office-new-item-form';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getLocale, getTranslations } from 'next-intl/server';
import { loadSheetsWorkspace } from '../_lib/context';
import { sheetsHref } from '../_lib/routes';

export const metadata: Metadata = { title: 'New workbook' };

export default async function NewSheetsPage({
  params,
}: {
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  const [{ wsId: ws }, locale] = await Promise.all([params, getLocale()]);
  const [{ wsId, canCreate }, t] = await Promise.all([
    loadSheetsWorkspace(ws),
    getTranslations('office-workspace.sheet'),
  ]);
  if (!canCreate) notFound();
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-6 md:px-8">
      <h1 className="font-semibold text-2xl">{t('new')}</h1>
      <OfficeNewItemForm
        wsId={wsId}
        kind="sheet"
        itemHrefBase={sheetsHref(locale, ws).base}
      />
    </div>
  );
}
