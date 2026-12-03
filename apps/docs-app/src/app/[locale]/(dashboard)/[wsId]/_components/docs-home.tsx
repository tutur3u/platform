'use client';

import { useQuery } from '@tanstack/react-query';
import { FilePlus, Search } from '@tuturuuu/icons';
import { listWorkspaceDocuments } from '@tuturuuu/internal-api/documents';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogTrigger } from '@tuturuuu/ui/dialog';
import { LoadingRegion, SkeletonList } from '@tuturuuu/ui/skeleton';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import { type DocsListItem, docsKeys } from '../_lib/queries';
import { DocumentCard } from './card';
import MyDialogContent from './dialog-content';
import { DocsErrorState } from './docs-error-state';
import { DocsImportButton, DocsImportDropZone } from './docs-import';
import { DocsSearch } from './docs-search';

function NewDocumentButton({ wsId }: { wsId: string }) {
  const t = useTranslations('documents');
  return (
    <Dialog>
      <DialogTrigger asChild>
        {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
        <Button className="gap-2">
          <FilePlus className="size-4" />
          {t('new-document')}
        </Button>
      </DialogTrigger>
      <MyDialogContent wsId={wsId} />
    </Dialog>
  );
}

export function DocsHome({
  wsId,
  initial,
}: {
  wsId: string;
  initial: { search: string; documents: DocsListItem[] };
}) {
  const t = useTranslations();
  const search = useSearchParams().get('search')?.trim().slice(0, 200) ?? '';
  const list = useQuery({
    queryKey: docsKeys.list(wsId, search),
    queryFn: async () =>
      (await listWorkspaceDocuments(wsId, { search, limit: 100 })).data,
    initialData: search === initial.search ? initial.documents : undefined,
  });

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto font-semibold text-2xl">
          {t('docs-markdown.product_name')}
        </h1>
        <DocsImportButton wsId={wsId} />
        <NewDocumentButton wsId={wsId} />
      </div>
      <Suspense>
        <DocsSearch />
      </Suspense>
      <DocsImportDropZone wsId={wsId}>
        {list.isPending ? (
          <LoadingRegion srLabel={t('docs-app.loading')}>
            <SkeletonList rows={4} withAvatar={false} />
          </LoadingRegion>
        ) : list.isError ? (
          <DocsErrorState
            error={list.error}
            retrying={list.isFetching}
            onRetry={() => void list.refetch()}
          />
        ) : list.data.length === 0 && search ? (
          <div className="flex flex-col items-center rounded-lg border border-dashed py-16 text-center">
            <Search className="mb-4 size-10 text-muted-foreground" />
            <p className="text-muted-foreground text-sm">
              {t('docs-markdown.no_results', { query: search })}
            </p>
          </div>
        ) : list.data.length === 0 ? (
          <div className="flex flex-col items-center rounded-lg border border-dashed py-16 text-center">
            <FilePlus className="mb-4 size-12 text-muted-foreground" />
            <p className="mb-2 font-medium text-foreground text-lg">
              {t('documents.no-documents')}
            </p>
            <p className="mb-6 max-w-sm text-muted-foreground text-sm">
              {t('ws-documents.empty_state_description')}
            </p>
            <NewDocumentButton wsId={wsId} />
          </div>
        ) : (
          <ul
            aria-label={t('docs-markdown.product_name')}
            className="divide-y rounded-lg border"
          >
            {list.data.map((document) => (
              <DocumentCard key={document.id} wsId={wsId} document={document} />
            ))}
          </ul>
        )}
      </DocsImportDropZone>
    </div>
  );
}
