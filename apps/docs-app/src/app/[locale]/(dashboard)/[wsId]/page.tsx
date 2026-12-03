import type { Metadata } from 'next';
import { connection } from 'next/server';
import { DocsHome } from './_components/docs-home';
import { loadDocsList } from './_lib/context';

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
  const { wsId, page } = await loadDocsList(ws, search);
  return (
    <DocsHome
      wsId={wsId}
      initial={{
        search: search ?? '',
        documents: page.data,
        total: page.pagination.filteredTotal,
      }}
    />
  );
}
