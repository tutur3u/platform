import { FileText } from '@tuturuuu/icons';
import { Empty } from '@tuturuuu/ui/empty';
import type { Metadata } from '@tuturuuu/start-bridge/next';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { getTranslations } from 'next-intl/server';
import { DocsHome } from './_components/docs-home';
import { isPersonalWorkspaceSlug } from '@/lib/entry';
import { loadDocsListOrNotEnabled } from './_lib/context';

export const metadata: Metadata = {
  title: 'Docs',
  description:
    'Write, import and share Markdown docs in your Tuturuuu workspace.',
};

export default async function DocsListPage({
  params,
  searchParams,
}: {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<{ search?: string | string[] }>;
}) {
  await connection();
  const { wsId: ws } = await params;
  const raw = (await searchParams).search;
  const search = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 200);
  const result = await loadDocsListOrNotEnabled(ws, search);
  if (result.status === 'not_enabled') {
    const t = await getTranslations('docs-home.empty');
    return (
      <div className="mx-auto flex min-h-[60vh] w-full max-w-lg flex-col justify-center px-4 py-12">
        <Empty
          icon={FileText}
          title={t('not_enabled_title')}
          description={t('not_enabled_description')}
          headingLevel={2}
        />
      </div>
    );
  }
  const { wsId, page } = result;
  return (
    <DocsHome
      wsId={wsId}
      routeWsId={ws}
      personal={isPersonalWorkspaceSlug(ws)}
      initial={{
        search: search ?? '',
        documents: page.data,
        total: page.pagination.filteredTotal,
      }}
    />
  );
}
