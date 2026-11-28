import { FilePlus, Search } from '@tuturuuu/icons';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { Button } from '@tuturuuu/ui/button';
import FeatureSummary from '@tuturuuu/ui/custom/feature-summary';
import { Dialog, DialogTrigger } from '@tuturuuu/ui/dialog';
import { Separator } from '@tuturuuu/ui/separator';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import { DocumentCard } from './card';
import MyDialogContent from './dialog-content';
import { DocsImportButton, DocsImportDropZone } from './docs-import';
import { DocsSearch } from './docs-search';

export const metadata: Metadata = {
  title: 'Docs',
  description:
    'Write, import and share Markdown docs in your Tuturuuu workspace.',
};

interface Props {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<{ search?: string | string[] }>;
}

export default async function DocumentsPage({ params, searchParams }: Props) {
  await connection();
  const rawSearch = (await searchParams).search;
  const search = (Array.isArray(rawSearch) ? rawSearch[0] : rawSearch)
    ?.trim()
    .slice(0, 200);

  return (
    <WorkspaceWrapper params={params}>
      {async ({ workspace, wsId }) => {
        const permissions = await getPermissions({
          wsId,
        });
        if (!permissions) notFound();
        const { withoutPermission } = permissions;

        if (withoutPermission('manage_documents')) redirect(`/${wsId}`);

        const documents = await getDocuments(wsId, search);

        const t = await getTranslations();

        const newDocumentLabel = t('documents.new-document');
        const noDocumentsLabel = t('documents.no-documents');

        return (
          <>
            <FeatureSummary
              pluralTitle={t('docs-markdown.product_name')}
              singularTitle={t('docs-markdown.singular')}
              description={t('ws-documents.description')}
              createTitle={t('ws-documents.create')}
              createDescription={t('ws-documents.create_description')}
              action={
                <div className="flex flex-wrap gap-2">
                  <DocsImportButton wsId={wsId} />
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button className="gap-2">
                        <FilePlus className="h-4 w-4" />
                        {newDocumentLabel}
                      </Button>
                    </DialogTrigger>
                    <MyDialogContent wsId={wsId} />
                  </Dialog>
                </div>
              }
            />
            <Separator className="my-4" />

            <Suspense>
              <DocsSearch />
            </Suspense>

            <DocsImportDropZone wsId={wsId}>
              {search && documents?.length === 0 ? (
                <div className="mt-4 flex flex-col items-center justify-center rounded-lg border border-dashed py-16 text-center">
                  <Search className="mb-4 h-10 w-10 text-muted-foreground/50" />
                  <p className="text-muted-foreground text-sm">
                    {t('docs-markdown.no_results', { query: search })}
                  </p>
                </div>
              ) : documents && documents.length === 0 ? (
                <div className="mt-4 flex flex-col items-center justify-center rounded-lg border border-dashed py-16 text-center">
                  <FilePlus className="mb-4 h-12 w-12 text-muted-foreground/50" />
                  <p className="mb-2 font-medium text-foreground text-lg">
                    {noDocumentsLabel}
                  </p>
                  <p className="mb-6 max-w-sm text-muted-foreground text-sm">
                    {t('ws-documents.empty_state_description')}
                  </p>
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button className="gap-2">
                        <FilePlus className="h-4 w-4" />
                        {newDocumentLabel}
                      </Button>
                    </DialogTrigger>
                    <MyDialogContent wsId={wsId} />
                  </Dialog>
                </div>
              ) : (
                <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                  {workspace &&
                    documents?.map((doc) => (
                      <DocumentCard
                        key={`doc-${doc.id}`}
                        wsId={workspace.id}
                        document={doc}
                      />
                    ))}
                </div>
              )}
            </DocsImportDropZone>
          </>
        );
      }}
    </WorkspaceWrapper>
  );
}

async function getDocuments(wsId: string, search?: string) {
  const supabase = await createAdminClient();

  let query = supabase
    .from('workspace_documents')
    .select('id, name, created_at')
    .eq('ws_id', wsId)
    .order('created_at', { ascending: false });

  if (search) {
    // Match the typed text literally rather than as LIKE wildcards.
    query = query.ilike('name', `%${search.replace(/[\\%_]/g, '\\$&')}%`);
  }

  const { data } = await query;
  return data;
}
