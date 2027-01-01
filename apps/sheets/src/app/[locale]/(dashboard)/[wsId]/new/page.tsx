import { OfficeNewItemForm } from '@tuturuuu/ui/office/workspace/office-new-item-form';
import type { Metadata } from '@tuturuuu/start-bridge/next';
import { notFound } from '@tuturuuu/start-bridge/next/navigation';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { getTranslations } from 'next-intl/server';
import { loadSheetsWorkspace } from '../_lib/context';
import { sheetsHref } from '../_lib/routes';

export const metadata: Metadata = { title: 'New workbook' };

export default async function NewSheetsPage({
  params,
}: {
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  const { wsId: ws } = await params;
  const [{ wsId, canCreate }, t] = await Promise.all([
    loadSheetsWorkspace(ws),
    getTranslations('office-workspace.sheet'),
  ]);
  if (!canCreate) notFound();
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <h1 className="font-semibold text-2xl">{t('new')}</h1>
      <OfficeNewItemForm
        wsId={wsId}
        kind="sheet"
        itemHrefBase={sheetsHref(ws).base}
      />
    </div>
  );
}
